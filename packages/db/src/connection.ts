import postgres from "postgres";

import { silentLogger, type Logger } from "./log.js";

/** The dev database from infra/docker-compose.yml (matches the apps' .env.example). */
export const DEV_DATABASE_URL = "postgres://idrisi:idrisi@localhost:5432/idrisi";

export interface ConnectOptions {
  /** Most connections in the pool. The migrator needs one. @default 1 */
  readonly max?: number;
  /** Server WARNINGs are logged here; routine NOTICEs ("already exists, skipping") are dropped. */
  readonly log?: Logger;
  /** Optional `search_path` for every connection, e.g. a test schema then `public`. */
  readonly searchPath?: readonly string[];
  /** `application_name` the server shows in `pg_stat_activity`. @default "idrisi-db" */
  readonly applicationName?: string;
}

/**
 * A `postgres` (npm) connection for the migrator, the worker and the tests.
 * `int8` columns such as `tracks.h3_cell` come back as `bigint`, the same as
 * the API's `pg` pool, so H3 cells round-trip without precision loss.
 */
export function connect(url: string, options: ConnectOptions = {}) {
  const log = options.log ?? silentLogger;
  return postgres(url, {
    max: options.max ?? 1,
    types: { bigint: postgres.BigInt },
    connection: {
      application_name: options.applicationName ?? "idrisi-db",
      ...(options.searchPath
        ? { search_path: options.searchPath.map((s) => `"${s}"`).join(", ") }
        : {}),
    },
    onnotice: (notice) => {
      if (notice.severity === "WARNING") {
        log({ level: "warn", msg: "postgres warning", detail: notice.message });
      }
    },
  });
}

export type Sql = ReturnType<typeof connect>;

/** Database URL without its password, for logs. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = "***";
    return parsed.toString();
  } catch {
    return "<unparseable DATABASE_URL>";
  }
}
