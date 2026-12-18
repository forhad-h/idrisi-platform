/**
 * The API's Postgres connection pool (`pg`), typed against the row types in
 * `@idrisi/shared`.
 *
 *   const db = createDbPool(dbConfigFromEnv());
 *   const entities = await queryRows<EntityRow>(db, "SELECT * FROM entities WHERE source = $1", ["opensky"]);
 *
 * `int8` values (`tracks.h3_cell`) are parsed as `bigint`, matching
 * `TrackRow.h3_cell` and the migrator's client, so H3 cells never lose
 * precision. The schema itself comes from `@idrisi/db` migrations.
 */
import pg from "pg";
import type { QueryResultRow } from "pg";

export type DbPool = pg.Pool;
/** Anything that can run a query: the pool or a checked-out client (inside a transaction). */
export type Queryable = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;

export interface DbConfig {
  readonly connectionString: string;
  /** Most connections in the pool (`DATABASE_POOL_MAX`). */
  readonly max: number;
  /** Optional `search_path`, e.g. a test schema followed by `public`. */
  readonly searchPath?: readonly string[];
}

/** Thrown when the database settings in the environment are missing or invalid. */
export class DbConfigError extends Error {
  override readonly name = "DbConfigError";
}

const DEFAULT_POOL_MAX = 10;

/** Reads `DATABASE_URL` (required) and `DATABASE_POOL_MAX` (default 10). */
export function dbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const connectionString = env["DATABASE_URL"]?.trim();
  if (!connectionString) {
    throw new DbConfigError("DATABASE_URL is not set (see apps/api/.env.example)");
  }
  if (!/^postgres(ql)?:\/\//.test(connectionString)) {
    throw new DbConfigError("DATABASE_URL must start with postgres:// or postgresql://");
  }
  const rawMax = env["DATABASE_POOL_MAX"]?.trim();
  const max = rawMax ? Number(rawMax) : DEFAULT_POOL_MAX;
  if (!Number.isInteger(max) || max < 1) {
    throw new DbConfigError(
      `DATABASE_POOL_MAX must be a positive integer, got ${JSON.stringify(rawMax)}`,
    );
  }
  return { connectionString, max };
}

const INT8_OID = 20;

/** `pg`'s default parsers, except `int8` → `bigint` (pg's default is a string). */
export const typeParsers: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === INT8_OID && format !== "binary"
      ? (value: string) => BigInt(value)
      : pg.types.getTypeParser(oid, format)) as pg.CustomTypesConfig["getTypeParser"],
};

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/** Called with errors from idle connections (e.g. the server restarting). */
export type PoolErrorHandler = (error: Error) => void;

const logPoolError: PoolErrorHandler = (error) => {
  process.stderr.write(
    `${JSON.stringify({ time: new Date().toISOString(), service: "idrisi-api", level: "error", msg: "postgres pool error", detail: error.message })}\n`,
  );
};

export function createDbPool(config: DbConfig, onError: PoolErrorHandler = logPoolError): DbPool {
  const searchPath = config.searchPath ?? [];
  for (const schema of searchPath) {
    if (!IDENTIFIER.test(schema))
      throw new DbConfigError(`Invalid schema name in searchPath: ${JSON.stringify(schema)}`);
  }
  const pool = new pg.Pool({
    connectionString: config.connectionString,
    max: config.max,
    application_name: "idrisi-api",
    types: typeParsers,
    ...(searchPath.length > 0 ? { options: `-c search_path=${searchPath.join(",")}` } : {}),
  });
  // Without a listener, an idle client's error would crash the process.
  pool.on("error", onError);
  return pool;
}

/** Runs a parameterised query and returns its rows typed as `Row`. */
export async function queryRows<Row extends QueryResultRow>(
  db: Queryable,
  text: string,
  values: readonly unknown[] = [],
): Promise<Row[]> {
  const result = await db.query<Row>(text, [...values]);
  return result.rows;
}
