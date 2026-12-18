/**
 * `pnpm db:migrate` and `pnpm db:reset`.
 *
 *   DATABASE_URL=postgres://… pnpm db:migrate
 *   pnpm db:reset            # drop + recreate + migrate (local hosts only)
 *   pnpm db:reset --force    # also on a non-local host
 *
 * Without DATABASE_URL both use the dev database from infra/docker-compose.yml.
 * Output is one JSON line per event; the exit code is non-zero on failure.
 */
import { DEV_DATABASE_URL, connect, redactUrl } from "./connection.js";
import { jsonLogger as log } from "./log.js";
import { migrate } from "./migrate.js";
import { resetDatabase } from "./reset.js";

const USAGE = "usage: cli.ts migrate | reset [--force]";

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...flags] = argv;
  const url = process.env["DATABASE_URL"] || DEV_DATABASE_URL;
  if (!process.env["DATABASE_URL"]) {
    log({
      level: "info",
      msg: "DATABASE_URL not set; using the dev database",
      database_url: redactUrl(url),
    });
  }

  const unknown = flags.filter((f) => f !== "--force" || command !== "reset");
  if ((command !== "migrate" && command !== "reset") || unknown.length > 0) {
    throw new Error(USAGE);
  }

  const started = Date.now();
  let result;
  if (command === "reset") {
    result = await resetDatabase(url, { force: flags.includes("--force"), log });
  } else {
    const sql = connect(url, { log });
    try {
      result = await migrate(sql, { log });
    } finally {
      await sql.end();
    }
  }
  log({
    level: "info",
    msg: result.applied.length > 0 ? "migrations complete" : "migrations up to date",
    command,
    schema: result.schema,
    applied: result.applied.length,
    already_applied: result.alreadyApplied,
    duration_ms: Date.now() - started,
  });
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const err = error instanceof Error ? error : new Error(String(error));
  log({ level: "error", msg: "migration run failed", error: err.name, detail: err.message });
  process.exitCode = 1;
});
