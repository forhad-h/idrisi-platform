import { performance } from "node:perf_hooks";

import { getTracer, withSpan } from "bayt-al-hikma/telemetry";

import type { Sql } from "./connection.js";
import { MIGRATIONS_DIR, readMigrations, type MigrationFile } from "./files.js";
import { silentLogger, type Logger } from "./log.js";

const tracer = getTracer("@idrisi/db");

/** Table that records which migrations have run, in the target schema. */
export const MIGRATIONS_TABLE = "schema_migrations";

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export interface MigrateOptions {
  /**
   * Schema to migrate. Tables and `schema_migrations` are created there, and
   * extension objects (PostGIS types, `gen_random_uuid`) resolve from
   * `public`. Tests pass a throwaway schema. @default "public"
   */
  readonly schema?: string;
  /** @default the package's `migrations/` directory */
  readonly migrationsDir?: string;
  /** Use these instead of reading a directory (tests). */
  readonly migrations?: readonly MigrationFile[];
  readonly log?: Logger;
}

export interface AppliedMigration {
  readonly version: string;
  readonly name: string;
  readonly durationMs: number;
}

export interface MigrateResult {
  readonly schema: string;
  /** Migrations applied by this run, in order. Empty when already up to date. */
  readonly applied: readonly AppliedMigration[];
  /** Migrations that were already recorded and left alone. */
  readonly alreadyApplied: number;
}

/** Thrown when an applied migration's file no longer matches what ran. */
export class MigrationChecksumError extends Error {
  override readonly name = "MigrationChecksumError";
}

interface AppliedRow {
  version: string;
  name: string;
  checksum: string;
}

/**
 * Applies every pending migration, in version order.
 *
 * - Each migration runs in its own transaction together with its
 *   `schema_migrations` row, so a failure leaves nothing half-applied and
 *   the next run retries it. Migration files must not contain their own
 *   `BEGIN`/`COMMIT` or statements that cannot run in a transaction.
 * - A transaction-scoped advisory lock per schema serialises concurrent
 *   runs (two containers starting at once); the loser sees the winner's
 *   rows and skips.
 * - Already-applied migrations are verified by checksum and never re-run,
 *   so running the migrator twice changes nothing.
 * - One structured log line per applied migration.
 */
export async function migrate(sql: Sql, options: MigrateOptions = {}): Promise<MigrateResult> {
  const schema = options.schema ?? "public";
  if (!SCHEMA_NAME.test(schema)) {
    throw new RangeError(
      `Schema name must match ${String(SCHEMA_NAME)}, got ${JSON.stringify(schema)}`,
    );
  }
  const log = options.log ?? silentLogger;
  const files =
    options.migrations ?? (await readMigrations(options.migrationsDir ?? MIGRATIONS_DIR));
  const lockKey = `idrisi.migrate:${schema}`;
  // `public` stays on the path so extension types and functions resolve.
  const searchPath = schema === "public" ? "public" : `"${schema}", public`;

  const applied = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    await tx`CREATE SCHEMA IF NOT EXISTS ${tx(schema)}`;
    await tx`
      CREATE TABLE IF NOT EXISTS ${tx(schema)}.${tx(MIGRATIONS_TABLE)} (
        version     TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        checksum    TEXT NOT NULL,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        duration_ms INTEGER NOT NULL
      )`;
    return tx<AppliedRow[]>`
      SELECT version, name, checksum FROM ${tx(schema)}.${tx(MIGRATIONS_TABLE)} ORDER BY version`;
  });

  const appliedByVersion = new Map(applied.map((row) => [row.version, row]));
  const known = new Set(files.map((f) => f.version));

  // Refuse to run anything if history was rewritten.
  for (const file of files) {
    const row = appliedByVersion.get(file.version);
    if (row && row.checksum !== file.checksum) {
      throw new MigrationChecksumError(
        `Migration ${file.fileName} was changed after it was applied to schema "${schema}" ` +
          `(recorded sha256 ${row.checksum.slice(0, 12)}…, file ${file.checksum.slice(0, 12)}…). ` +
          `Add a new migration instead of editing an applied one.`,
      );
    }
  }
  for (const row of applied) {
    if (!known.has(row.version)) {
      log({
        level: "warn",
        msg: "applied migration has no file",
        schema,
        version: row.version,
        name: row.name,
      });
    }
  }

  const latestApplied = applied.at(-1)?.version;
  const result: AppliedMigration[] = [];

  for (const file of files) {
    if (appliedByVersion.has(file.version)) continue;
    if (latestApplied !== undefined && file.version < latestApplied) {
      log({
        level: "warn",
        msg: "applying migration older than the latest applied one",
        schema,
        version: file.version,
        latest: latestApplied,
      });
    }

    const started = performance.now();
    const ran = await withSpan(
      tracer,
      "db.migrate",
      { "db.migration.version": file.version, "db.migration.name": file.name, "db.schema": schema },
      () =>
        sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
          const [already] = await tx`
        SELECT 1 FROM ${tx(schema)}.${tx(MIGRATIONS_TABLE)} WHERE version = ${file.version}`;
          if (already) return false;
          await tx.unsafe(`SET LOCAL search_path TO ${searchPath}`);
          await tx.unsafe(file.sql);
          const durationMs = Math.round(performance.now() - started);
          await tx`
        INSERT INTO ${tx(schema)}.${tx(MIGRATIONS_TABLE)} (version, name, checksum, duration_ms)
        VALUES (${file.version}, ${file.name}, ${file.checksum}, ${durationMs})`;
          return true;
        }),
    );
    if (!ran) continue;

    const durationMs = Math.round(performance.now() - started);
    result.push({ version: file.version, name: file.name, durationMs });
    log({
      level: "info",
      msg: "migration applied",
      schema,
      version: file.version,
      name: file.name,
      duration_ms: durationMs,
    });
  }

  return { schema, applied: result, alreadyApplied: files.length - result.length };
}
