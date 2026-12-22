# @idrisi/db

The al-Idrisi schema as plain SQL migrations, and the small runner that
applies them (using [`postgres`](https://github.com/porsager/postgres) from npm).

**Status:** complete, [Plan 03](../../design/build-roadmap.md#plan-03--core-schema--migrations-runner).

## Commands

Run from the repo root, with the data plane up (`make infra/up`):

```sh
pnpm db:migrate          # apply pending migrations (make db/migrate)
pnpm db:reset            # drop + recreate the database, then migrate (make db/reset)
pnpm db:reset --force    # the same on a non-local host; never on data you care about
```

Both read `DATABASE_URL`, falling back to the dev database
`postgres://idrisi:idrisi@localhost:5432/idrisi` from `infra/docker-compose.yml`.
Output is one JSON line per event, for example:

```json
{"time":"…","service":"idrisi-db","level":"info","msg":"migration applied","schema":"public","version":"0001","name":"init","duration_ms":34}
```

The exit code is non-zero when anything fails.

## Migrations

| File | What it does |
|---|---|
| `migrations/0001-init.sql` | README §8: extensions (`IF NOT EXISTS`), `entities`, `tracks` (TimescaleDB hypertable on `ts`), `geofences`, `alerts`, `news_events`, `audit_log`, and every §8 index. |
| `migrations/0002-audit-log-hash-chain.sql` | `audit_log.prev_hash` / `hash`, the tamper-evidence columns Plan 16 writes. After it, `audit_log` is exactly §8's. |

Rules the runner enforces:

- **Names:** `NNNN-kebab-case.sql`, applied in lexical order. A misnamed
  `.sql` file or a repeated version is an error, not a silent skip.
- **One transaction per migration**, together with its `schema_migrations`
  row. A failure leaves nothing half-applied; fix the file and re-run.
  So a migration must not contain `BEGIN`/`COMMIT` or statements that
  cannot run in a transaction (`CREATE INDEX CONCURRENTLY`).
- **Never edit an applied migration.** Each file's sha256 is recorded; if it
  changes, the runner stops before applying anything. Add a new file.
- **Idempotent.** Applied versions are skipped, so running twice is a no-op.
- **Safe to run concurrently.** A per-schema advisory lock serialises runs
  (for example two containers starting together).

`schema_migrations` (`version`, `name`, `checksum`, `applied_at`,
`duration_ms`) lives next to the tables, so `\dt` lists it beside the six
core tables.

## In code

```ts
import { connect, migrate, jsonLogger } from "@idrisi/db";

const sql = connect(process.env.DATABASE_URL!);
await migrate(sql, { log: jsonLogger });
await sql.end();
```

`migrate(sql, { schema })` targets another schema; extension types and
functions still resolve from `public`.

Row types live in [`@idrisi/shared`](../shared/README.md) and use the
database's column names; the API's `pg` pool is
[`apps/api/src/db/client.ts`](../../apps/api/src/db/client.ts). Both clients
parse `int8` as `bigint`, so `tracks.h3_cell` round-trips exactly.

## Tests

`pnpm test` runs the unit tests everywhere. The database tests run only when
`TEST_DATABASE_URL` is set, and are skipped otherwise (CI sets it):

```sh
make infra/up
TEST_DATABASE_URL=postgres://idrisi:idrisi@localhost:5432/idrisi pnpm test
```

Each test file migrates its own throwaway schema (`@idrisi/db/testing`) and
drops it afterwards; the reset test creates and drops its own database. They
cover: all six tables and the hypertable exist, the shared row types match
the live columns, `audit_log` ends as §8, a second run changes nothing,
concurrent runs apply each migration once, an edited migration is refused, a
failed migration rolls back, the `tracks` GIST and H3 indexes are used
(`EXPLAIN`), and `h3_cell` holds the `bayt-al-hikma/h3` cell of the point.
