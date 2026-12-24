# `infra/` — local data plane

**Status:** Plan 02 complete. Postgres 16 with PostGIS and TimescaleDB, plus
Redis, in Docker Compose. Plan 07 adds the telemetry stack (OTel Collector
and OpenObserve); see [Telemetry stack](#telemetry-stack-plan-07).

## Quick start

```sh
make up            # start every stack (today: this one) and wait until healthy
make db/psql       # psql into the application database
make redis/cli     # redis-cli into Redis
make down          # stop, keep data
make reset         # stop and delete the volumes (destroys local data)
make infra/check   # throwaway stack: assert versions + health, then tear down
```

`make infra/up` / `make infra/down` start and stop this stack alone; once
`apps/docker-compose.yml` exists (Plan 04+), `make up` also starts the
apps. Both services report healthy
in a few seconds; the first run also downloads the images (the Postgres
image is about 4.4 GB).

## Services

| Service  | Image                                        | Host port (127.0.0.1 only) | Volume              |
|----------|----------------------------------------------|----------------------------|---------------------|
| postgres | `timescale/timescaledb-ha:pg16.16-ts2.32.3`  | `5432` (`IDRISI_PG_PORT`)   | `idrisi-pg-data`    |
| redis    | `redis:7.4-alpine` (append-only file on)     | `6379` (`IDRISI_REDIS_PORT`)| `idrisi-redis-data` |

Versions inside the Postgres image: PostgreSQL 16.16, TimescaleDB 2.32.3,
PostGIS 3.7.0. The image also ships `h3`/`h3_postgis`, which are **not**
enabled; H3 cells are computed in TypeScript (`packages/h3`).

Ports bind to `127.0.0.1` only, so the dev database is not reachable from
the network.

## Connection strings

These match the defaults in `apps/api/.env.example` and
`apps/worker/.env.example`:

| What     | Value                                           |
|----------|-------------------------------------------------|
| Postgres | `postgres://idrisi:idrisi@localhost:5432/idrisi` |
| Redis    | `redis://localhost:6379`                         |

Dev-only credentials. To change them, or the ports and volume names, copy
`infra/.env.example` to `infra/.env` (Compose reads it automatically) and
keep `DATABASE_URL` in the app env files in step.

## What happens on first start

When the Postgres volume is new, the image runs its init scripts once:

1. Timescale's own scripts create `timescaledb` in `postgres`, `template1`
   and the app database, and run `timescaledb-tune` (inputs pinned to
   `TS_TUNE_MEMORY=1GB`, `TS_TUNE_NUM_CPUS=2` so every machine gets the
   same config). Telemetry to Timescale is off.
2. [`initdb.d/01-extensions.sh`](./initdb.d/01-extensions.sh) enables
   `postgis`, `timescaledb` and `pgcrypto` in the app database
   (`IF NOT EXISTS`).

The schema itself is not created here: run `make db/migrate` (Plan 03, [`packages/db`](../packages/db/README.md)).
Because the init scripts run only on a new volume, use `make reset` to
re-run them.

The Postgres healthcheck passes only when the server accepts TCP
connections **and** all three extensions exist, so `make up` returns once
the database is really ready.

## Known log lines

On a **new** volume, the init phase logs these lines from Timescale's
image; they are expected and harmless:

- `ERROR: background worker "TimescaleDB Background Worker Scheduler for database 1" trying to connect to template database, exiting` — the image installs TimescaleDB into `template1`, and its scheduler refuses to run there.
- `FATAL: terminating background worker "TimescaleDB Background Worker …" due to administrator command` — the temporary init server shutting down (also seen on every `make down`).

After `PostgreSQL init process complete; ready for start up.`, startup must
be error-free; `scripts/check-infra.sh` asserts exactly that.

On hosts without IPv6, Redis warns `Could not create server TCP listening
socket ::*:6379`; it still listens on IPv4. A `Memory overcommit must be
enabled` warning is a host kernel setting and is safe to ignore in dev.

## Check script

[`scripts/check-infra.sh`](../scripts/check-infra.sh) (`make infra/check`)
starts the stack under its own project name (`idrisi-check`), ports
(`55432`, `56379`) and volumes, so it never touches your dev data. It
asserts:

- both services healthy within 30 s (image pulls not counted);
- `PostGIS_Version()` answers and the library is `3.x`;
- TimescaleDB is `2.x`, and `pgcrypto` is enabled;
- a hypertable with a `geometry(Point, 4326)` column can be created
  (in a rolled-back transaction);
- `redis-cli ping` returns `PONG`;
- no `ERROR`/`FATAL`/`PANIC` in Postgres' real startup, no errors from Redis;

then removes its containers and volumes. Override the expected versions
with `CHECK_INFRA_POSTGIS` / `CHECK_INFRA_TIMESCALEDB` (prefix match).

## Telemetry stack (Plan 07)

```sh
make obs/up      # every stack plus the OTel Collector and OpenObserve; apps export to the Collector
make obs/check   # assert API and worker traces, a browser span and metrics reach OpenObserve
make obs/dashboards  # re-import the saved dashboards and check each panel's query runs
make obs/logs    # follow the Collector and OpenObserve
make obs/reset   # stop both and delete OpenObserve's data
```

The stack is the shared one from bayt-al-hikma (`infra/observability/` in the
package, included by [`docker-compose.observability.yml`](docker-compose.observability.yml)),
so run `pnpm install` first; its Collector config is the one place that names
the backend. The apps and the map speak OTLP to the Collector only (`:4318`
HTTP, `:4317` gRPC). OpenObserve's UI is http://localhost:5080, dev login in
[`observability.env`](observability.env) (`admin@idrisi.local` /
`Idrisi-dev-2026!`). Ports can move with the `OBS_*_PORT` variables. The
Collector's own metrics are on http://localhost:8888/metrics. For browser
spans, run the map with
`NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`; the
Collector allows `OBS_WEB_ORIGIN` (default `http://localhost:3000`).
Under `make obs/up`, Postgres and Redis also forward their logs to the
Collector (Docker's fluentd driver, port `24224`); in OpenObserve they are
the `idrisi-postgres` and `idrisi-redis` services. `docker compose logs`
still shows them. `otel/collector.prod.yaml` is a stub for Plan 17.

Saved dashboards live in [`observability/dashboards/`](observability/dashboards/)
as OpenObserve JSON; `make obs/up` imports them with the shared importer
(`bayt-al-hikma/infra/observability/dashboards.mjs`, replacing same-titled ones).
"al-Idrisi overview" shows API requests and p95 latency, worker polls and
errors, and Postgres and Redis warnings and latest log lines. To change one,
edit it in the OpenObserve UI, export it, and replace the file.
