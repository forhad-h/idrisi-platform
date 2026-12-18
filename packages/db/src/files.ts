import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The package's own `migrations/` directory. */
export const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));

/** `0001-init.sql` → version `0001`, name `init`. */
const FILE_NAME = /^(\d{4})-([a-z0-9]+(?:-[a-z0-9]+)*)\.sql$/;

/** One SQL migration file, read and fingerprinted. */
export interface MigrationFile {
  /** Four-digit version, the sort key and the `schema_migrations` primary key. */
  readonly version: string;
  /** The kebab-case part of the file name. */
  readonly name: string;
  readonly fileName: string;
  readonly sql: string;
  /** sha256 of the file's bytes, hex. Detects edits to an already-applied migration. */
  readonly checksum: string;
}

/** Thrown when the migrations directory holds a file the runner cannot use. */
export class MigrationFileError extends Error {
  override readonly name = "MigrationFileError";
}

export function checksumOf(contents: string): string {
  return createHash("sha256").update(contents, "utf8").digest("hex");
}

/**
 * Reads every `NNNN-name.sql` file in `dir`, in lexical order.
 *
 * Any other `.sql` file, or two files sharing a version, is an error rather
 * than something to skip: a misnamed migration that silently never runs is
 * worse than a failed deploy. Non-SQL files (a README) are ignored.
 */
export async function readMigrations(dir: string = MIGRATIONS_DIR): Promise<MigrationFile[]> {
  const fileNames = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const seen = new Map<string, string>();
  const migrations: MigrationFile[] = [];

  for (const fileName of fileNames) {
    const match = FILE_NAME.exec(fileName);
    if (!match) {
      throw new MigrationFileError(
        `Migration file "${fileName}" must be named NNNN-kebab-case-name.sql`,
      );
    }
    const [, version, name] = match as unknown as [string, string, string];
    const clash = seen.get(version);
    if (clash) {
      throw new MigrationFileError(
        `Migrations "${clash}" and "${fileName}" share version ${version}`,
      );
    }
    seen.set(version, fileName);

    const sql = await readFile(path.join(dir, fileName), "utf8");
    if (sql.trim() === "") throw new MigrationFileError(`Migration file "${fileName}" is empty`);
    migrations.push({ version, name, fileName, sql, checksum: checksumOf(sql) });
  }
  return migrations;
}
