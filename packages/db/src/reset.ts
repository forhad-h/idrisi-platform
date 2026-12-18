import { connect } from "./connection.js";
import { silentLogger, type Logger } from "./log.js";
import { migrate, type MigrateOptions, type MigrateResult } from "./migrate.js";

/** Hosts `resetDatabase` will drop a database on without `force`. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Thrown when a reset is refused before anything is dropped. */
export class ResetRefusedError extends Error {
  override readonly name = "ResetRefusedError";
}

export interface ResetOptions extends Pick<MigrateOptions, "migrationsDir" | "migrations"> {
  /** Allow a non-local host. Never set this against a database you care about. */
  readonly force?: boolean;
  readonly log?: Logger;
}

/**
 * Drops the database named in `url`, creates it again and migrates it:
 * `pnpm db:reset`. Connects to the server's `postgres` maintenance database
 * to do the drop, so the role in `url` needs CREATEDB (the dev role is a
 * superuser).
 *
 * Refuses non-local hosts unless `force` is set, and never touches the
 * `postgres` or template databases.
 */
export async function resetDatabase(
  url: string,
  options: ResetOptions = {},
): Promise<MigrateResult> {
  const log = options.log ?? silentLogger;
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));

  if (database === "" || database === "postgres" || database.startsWith("template")) {
    throw new ResetRefusedError(`Refusing to reset database ${JSON.stringify(database)}`);
  }
  if (!options.force && !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new ResetRefusedError(
      `Refusing to reset a database on non-local host "${parsed.hostname}"; pass --force if you mean it`,
    );
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = connect(adminUrl.toString(), { log });
  try {
    await admin`DROP DATABASE IF EXISTS ${admin(database)} WITH (FORCE)`;
    log({ level: "info", msg: "database dropped", database });
    await admin`CREATE DATABASE ${admin(database)}`;
    log({ level: "info", msg: "database created", database });
  } finally {
    await admin.end();
  }

  const sql = connect(url, { log });
  try {
    return await migrate(sql, { ...options, log });
  } finally {
    await sql.end();
  }
}
