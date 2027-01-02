# Build Roadmap — Small, Shippable, Production-Graded

**Status:** Accepted (Plans 00–08 and 11–14 complete, 10 and 16 complete
except the parts that need an outside key or account; 09, 15 and 17 wait on
keys or accounts)
**Owner:** al-Idrisi core
**Last verified:** 2026-12-18
**Revision:** 2026-12-18 — reordered from observability-first to
map-first: the first live slice (OpenSky flights on the map) now comes
straight after scaffolding, and telemetry follows it.

This document is the canonical sequence of plans that delivers
[`README.md`](../README.md) §9. It splits the 8-week roadmap into **18 small
shippable plans (00–17)**, each:

- **1–3 days** of work
- **End-to-end verifiable** (run-it smoke test + automated Vitest/Playwright)
- **Production-grade delta** in at least one dimension (ingestion, data,
  UI, geo, security, deploy, ops)

The roadmap is a **design** document: it explores sequencing and
rationale. The contracts each plan produces (schemas, ADRs, configs)
graduate to `specs/` or `docs/` once accepted.

---

## Why this ordering — first live slice, then telemetry

The earlier version of this roadmap was observability-first: it put the
telemetry package and the OpenObserve stack ahead of any real work. It was
reordered on 2026-12-18 so that the **first thing built on the scaffolding
is a thin vertical slice that shows live aircraft on a map**:

```
00 scaffolding → 01 H3 → 02 data plane → 03 schema → 04 OpenSky ingest → 05 map
```

Telemetry (Plans 06–07) lands **immediately after** that slice, before
any second source, realtime push, geofences or alerts.

Why:

1. **Risk first.** The riskiest assumptions are in the data path (OpenSky
   rate limits, PostGIS + TimescaleDB together, deck.gl at 1,000+ icons),
   not in the telemetry plumbing. Proving the slice early surfaces them
   while they are cheap to fix.
2. **Telemetry gets something real to observe.** Instrumenting an API, a
   worker and a web app that already exist produces meaningful spans and
   metrics (`opensky.fetch`, ingest counters, page loads) instead of a
   sample app's synthetic traffic.
3. **Later plans still inherit it.** Every plan from 08 onward — realtime
   fanout, more sources, geofences, alerts — arrives in a world where
   traces, metrics and logs are already wired.

The trade-off: Plans 01–05 are verified with tests, `curl`, `psql` and
structured logs rather than dashboards. Plan 06 then retrofits spans onto
exactly the code paths those plans created, so nothing is lost.

The **telemetry neutrality invariant** (no app code names a telemetry
backend) holds from day one regardless; Plan 06 makes it a build-time
check.

---

## How to read this document

- **Plan NN** sections are ordered. Each has the same shape:
  **Goal → Deliverables → Definition of Done → Tests → Production-grade delta.**
- The numbers are a **suggested order**. Plans may run out of order or be
  skipped; nothing assumes strict sequence between non-adjacent plans.
- Each plan lands as **one pull request** for review.
- **Cross-cutting invariants** at the bottom apply to every plan.

---

## Decisions (confirmed)

| Decision | Choice |
|---|---|
| Repo layout | **Monorepo**: `apps/api`, `apps/web`, `apps/worker`, `packages/shared`, `packages/h3`, `packages/telemetry` |
| Per-plan verification | **Both**: run-it smoke test (`docker compose up` + `curl` + UI) **and** automated tests (Vitest unit + Playwright E2E) |
| Sequencing | **Map-first.** Scaffolding, then the first live map slice, then telemetry, then everything else. |
| Auth / RBAC / audit | **Deferred** to Defense Polish (last phase), matching `README.md` §9 timing |
| Node runtime | **Node 22 LTS** (`engines.node >=22.12`). Node 20 reached end of life on 2026-04-30, and the current Vitest requires 22.12+. |

---

## Plan 00 — Repository scaffolding (monorepo + root tooling)

**Status:** Complete.

**Goal:** Establish the monorepo structure the README §13 expects, without
changing the existing `design/`, `docs/` or `specs/` folders. Everything
else in the roadmap is a workspace package.

**Deliverables**

- `pnpm-workspace.yaml` declaring `apps/*` and `packages/*` workspaces,
  with a pnpm **catalog** pinning the shared dev tools (TypeScript, Vitest,
  Vite, `@types/node`) once for every package.
- `package.json` with `engines.node>=22.12`, `packageManager`, and root
  scripts: `dev`, `lint`, `typecheck`, `test`, `e2e`, `format`.
- `apps/api/`, `apps/web/`, `apps/worker/` placeholder packages with a
  README, a `package.json` (`name`, `private:true`) and a `tsconfig.json`
  extending the base config.
- `packages/shared/`, `packages/h3/`, `packages/telemetry/` placeholder
  packages of the same shape. Packages without source carry a one-line
  `src/index.ts` (`export {}`) so `tsc` has an input.
- `.editorconfig`, `.gitignore`, `.nvmrc`, `tsconfig.base.json`
  (strict, ES2022, NodeNext), ESLint (flat config, typescript-eslint) and
  Prettier.
- `Makefile` with shortcuts: `make up`, `make down`, `make logs`,
  `make test`, `make e2e`, `make reset` (plus `install`, `typecheck`,
  `lint`, `format`, `help`). The compose targets pick up
  `infra/docker-compose.yml` and `apps/docker-compose.yml` only when those
  files exist.
- `apps/api/.env.example`, `apps/worker/.env.example`,
  `apps/web/.env.example` listing every env var future plans will need,
  even if unused yet — prevents drift.

**Definition of Done**

- `pnpm install` from repo root completes successfully.
- `pnpm -r typecheck` exits 0.
- `pnpm -r test` exits 0 (`vitest run --passWithNoTests`).
- `pnpm lint` exits 0.
- `make up` starts every compose stack that exists; until Plan 02 adds the
  first one, it prints that there is nothing to start and exits 0.

**Tests**

- Vitest configured at the root (`test.projects` over `apps/*` and
  `packages/*`); `apps/api/src/__tests__/smoke.test.ts` asserting
  `1+1===2` proves the toolchain is wired.

**Production-grade delta:** monorepo toolchain and shared TS config make
every subsequent plan consistent from day one — no per-plan config drift.

---

## Plan 01 — H3 indexing utility (`packages/h3`)

**Status:** Complete. Anchored to `README.md` §5 (Geospatial), §9
Phase 1 ("H3 indexing utility"). Comes first because it's pure TypeScript
with no external services — it sets the testing pattern every later
package follows, and Plan 03's `tracks` insert needs it.

**Goal:** Pure-TS H3 helpers used by the API and worker, with tests.

**Deliverables**

- `packages/h3/src/index.ts`:
  - `latLngToCell(lat, lon, resolution)` (resolution 7 by default — defense-standard for city-block scale).
  - `cellToLatLng(cell)`.
  - `cellToBoundary(cell)` (for GeoJSON).
  - `compactCells(cells)` / `uncompactCells(cells, resolution)` for rollups.
  - `kRing(cell, k)` for proximity.
- `packages/h3/package.json` depending on `h3-js`, with `exports`.
- `packages/h3/README.md` with usage + resolution guide.

**Definition of Done**

- `pnpm -F @idrisi/h3 test` runs and passes.
- The package is importable as `@idrisi/h3` from `apps/api` and
  `apps/worker` (a typecheck proves the workspace link).

**Tests**

- Vitest unit tests covering:
  - known lat/lng → cell round-trips,
  - kRing size = 3k² + 3k + 1 (away from pentagons),
  - boundary returns a closed GeoJSON polygon,
  - compact/uncompact are inverse.

**Production-grade delta:** geospatial math is unit-tested, not buried
inside the API — same code in tests as in production. And the testing
pattern (Vitest + golden fixtures) is established before any service is
written.

---

## Plan 02 — Data plane: Postgres + PostGIS + TimescaleDB + Redis (compose only)

**Status:** Complete. Built with `timescale/timescaledb-ha:pg16.16-ts2.32.3`
(PostgreSQL 16.16, TimescaleDB 2.32.3, **PostGIS 3.7.0**) and
`redis:7.4-alpine`; see [`infra/README.md`](../infra/README.md).
PostGIS is 3.7 rather than the 3.4 written below: Timescale's current
image ships 3.7, and the alternative (`postgis/postgis:16-3.4`, on Debian
bullseye, plus TimescaleDB) means building and maintaining our own image.
3.7 keeps the same 3.x API, so the DoD check asserts `3.x`.

**Goal:** Bring up the durable data plane locally, with healthchecks and
persistent volumes, ready for migrations in Plan 03.

**Deliverables**

- `infra/docker-compose.yml` (the first stack `make up` picks up) with:
  - a Postgres 16 image carrying both PostGIS 3.4 and TimescaleDB 2.x
    (e.g. `timescale/timescaledb-ha:pg16`, or `postgis/postgis:16-3.4`
    with TimescaleDB installed), extensions enabled at init time via
    `initdb.d/01-extensions.sh`.
  - `redis:7` with healthcheck.
  - Named volumes: `idrisi-pg-data`, `idrisi-redis-data`.
- `infra/README.md` with port table and connection strings (matching the
  `.env.example` defaults from Plan 00).
- Root `Makefile` gains `infra/up`, `infra/down`, `db/psql` (as built,
  also `infra/check` and `redis/cli`).

**Definition of Done**

- `make up` brings the stack up; both services healthy within 30s.
- `make db/psql` opens psql.
- `SELECT PostGIS_Version();` returns `3.4.x` (as built: `3.7`, see Status).
- `SELECT extversion FROM pg_extension WHERE extname='timescaledb';` returns
  `2.x`.
- `docker compose logs` shows Postgres and Redis startup with no errors.

**Tests**

- A `scripts/check-infra.sh` shell test that starts the compose stack,
  runs the two SQL checks above, asserts, then tears down.

**Production-grade delta:** data plane is up and deterministic — the
foundation every later plan builds on.

---

## Plan 03 — Core schema + migrations runner

**Status:** Complete. Built as [`packages/db`](../packages/db/README.md)
(migrations + runner), row types in `packages/shared/src/types/`, and
`apps/api/src/db/client.ts`. Notes on what was built:

- `0001-init.sql` is §8 verbatim except `CREATE EXTENSION IF NOT EXISTS`
  and the two `audit_log` hash columns, which `0002` adds as written
  below; after `0002` every table is exactly §8's (a test checks the
  live columns against the shared types).
- `schema_migrations` also stores each file's sha256: an edited applied
  migration stops the run. Each migration runs in one transaction under a
  per-schema advisory lock, so concurrent runs are safe.
- `\dt` lists the 6 tables below plus `schema_migrations` (and PostGIS's
  `spatial_ref_sys` in `public`).
- `int8` is parsed as `bigint` by both clients, so `tracks.h3_cell` is
  exact; row types use the database's own snake_case column names.
- The same PR added CI (`.github/workflows/ci.yml`): typecheck, lint and
  unit tests, plus a database job that runs the Plan 02 infra check,
  migrates twice and runs the database tests against the real image.

**Goal:** Land the `entities`, `tracks`, `geofences`, `alerts`,
`news_events`, `audit_log` tables with real, reproducible migration
tooling.

**Deliverables**

- `packages/db/` package with:
  - `migrations/0001-init.sql` containing `README.md` §8 DDL verbatim
    (PostGIS + TimescaleDB extensions, hypertables, indexes). Use
    `CREATE EXTENSION IF NOT EXISTS`: Plan 02's init script already
    enables all three extensions in the dev database.
  - `migrations/0002-audit-log-hash-chain.sql` adding `prev_hash` /
    `hash` columns to `audit_log` (used in Defense Polish).
  - A small `pnpm db:migrate` script using `postgres` (npm) to apply SQL
    files in lexical order, recording applied versions in a
    `schema_migrations` table.
  - `pnpm db:reset` (drop + recreate + migrate).
- `packages/shared/src/types/entity.ts`, `track.ts`, etc. — pure TS types
  matching the DB rows. No runtime dependencies.
- `apps/api/src/db/client.ts` exporting a typed `pg` Pool.

**Definition of Done**

- Fresh DB → `pnpm db:migrate` succeeds; all tables exist.
- `psql` `\dt` shows the 6 tables; `\d tracks` shows the hypertable.
- A test inserts an entity + a track point, asserts GIST/H3 indexes are
  used (`EXPLAIN`).
- Re-running migrations is idempotent (no duplicate rows).
- The migrator logs one structured line per applied migration.

**Tests**

- Vitest integration test using a throwaway Postgres schema, exercising
  the migrator.
- A `tracks` insert test verifying `h3_cell` is populated (H3 helper
  from Plan 01).

**Production-grade delta:** durable schema is reproducible across
machines; types are shared between API/worker/web — no string drift.

---

## Plan 04 — OpenSky fetcher (BullMQ scheduled job) + entities API

**Status:** Complete. Built in [`apps/worker`](../apps/worker/README.md)
and [`apps/api`](../apps/api/README.md), run by `apps/docker-compose.yml`.
Anchored to `README.md` §9 Phase 1 ("OpenSky fetcher, every 30s"). Notes
on what was built:

- Anonymous OpenSky by default; OAuth2 client credentials
  (`OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET`) are optional. Anonymous
  access allows 400 credits a day, about 3 hours of 30s fetches; a 429
  makes the worker wait for OpenSky's retry time (kept in Redis).
- Track points are deduplicated on `(entity_id, ts)`, so a repeated
  OpenSky snapshot adds nothing. The writer is source-neutral for later
  feeds.
- `tracks.recent` takes `entityId` as optional (all entities when
  omitted, over at most a day) and `sinceMs` as epoch ms.
  `entities.list` returns each entity's newest point and takes filters.
  On the wire, times are ISO strings and `h3_cell` is hex.
- The apps are bundled with esbuild into one file each (workspace
  packages export TypeScript); alpine final images. A one-shot
  `migrate` service applies the schema before the worker and API start,
  and `make up` now rebuilds the images when code changed.
- Tests use fixtures in OpenSky's documented shape. The real-network
  tick is opt-in (`OPENSKY_LIVE=1`), and CI's `stack` job runs
  `make up` against the live API instead, so a rate-limited runner
  doesn't fail every PR.

**Goal:** Real ingest. Pull OpenSky states-all every 30s, write to
`entities` + `tracks`, expose a typed query endpoint.

**Deliverables**

- `apps/worker/src/jobs/opensky.ts`:
  - Fetches `https://opensky-network.org/api/states/all?lamin=…&lomin=…`.
  - For a configurable bbox (`OPENSKY_BBOX`, default: NYC) every 30s,
    with optional OAuth2 client credentials.
  - Upserts `entities` (`external_id=icao24`, `source='opensky'`).
  - Bulk-inserts into `tracks` (hypertable) with H3 cell pre-computed
    via `@idrisi/h3`.
  - Logs one structured line per fetch (records, duration, HTTP status).
    Spans and counters are added in Plan 06.
- `apps/worker/src/queue.ts` — BullMQ queue + scheduler.
- `apps/api/src/server.ts` — Fastify + tRPC, `GET /healthz`.
- `apps/api/src/routers/entities.ts` (tRPC) — `entities.list`,
  `entities.byId`, `tracks.recent(entityId, sinceMs)`.
- `apps/worker` + `apps/api` Dockerfiles (multi-stage, distroless or
  alpine final).
- `apps/docker-compose.yml` to run worker + api (picked up by `make up`).

**Definition of Done**

- `make up` brings everything up; worker logs show fetches every 30s.
- `psql -c "SELECT count(*) FROM tracks WHERE ts > now() - interval '5 minutes'"`
  grows monotonically.
- `curl http://localhost:4000/trpc/entities.list` returns JSON with
  real aircraft.
- `curl http://localhost:4000/trpc/tracks.recent?…` returns recent points.
- `curl http://localhost:4000/healthz` returns 200.

**Tests**

- Vitest unit test: parser correctly maps OpenSky state vector → row.
- Vitest unit test: upsert is idempotent under repeated runs.
- Integration test (real network): one fetcher tick, asserts DB rows.
  (As built: a database tick on fixtures in every run, a live tick
  opt-in, and live `make up` in CI's `stack` job.)

**Production-grade delta:** the platform now has real ingest, real
persistence, real query — not a mock.

---

## Plan 05 — MapLibre + deck.gl basemap + aircraft layer (first visible slice)

**Status:** Complete. Built in [`apps/web`](../apps/web/README.md).
Anchored to `README.md` §9 Phase 1 ("MapLibre GL basemap with deck.gl
IconLayer"). Notes on what was built:

- Next.js 16 (App Router, React 19) rather than 14, which is out of
  support; the same version Nizam al-Mulk uses.
- Basemap: OpenFreeMap Liberty (free, no key) rather than the MapLibre
  demo style, which shows only country outlines and is near blank over a
  city. Any style works via `NEXT_PUBLIC_MAP_STYLE_URL`; if it can't load
  the map shows a plain background so the aircraft still draw.
- Formatting, the altitude colour ramp and great-circle dead reckoning
  come from `bayt-al-hikma` (`/format`, `/geo`); the app adds no helpers
  of its own. Aircraft move along their heading between polls, capped at
  60 s after their last report.
- Polling: `entities.list` at start and every 30 s (and soon after an
  unknown aircraft appears) for callsigns and countries; `tracks.recent`
  every second, looking back 60 s before the newest point seen, because a
  point's time is when the aircraft reported it, not when it was stored.
- The settings are read by the server on each request and passed to the
  browser, so a build needs no rebuild to point at another API. `make up`
  now sets the API's `CORS_ORIGIN` to `http://localhost:3000`.
- "1,000+ aircraft" depends on the bounding box: the default New York box
  held about 73 aircraft in the Plan 04 live run. The Playwright tests
  render about 1,200 fixture aircraft with the API mocked, in CI's `e2e`
  job; the screenshot is kept as a CI artifact rather than committed.
- No web container yet: the map runs with `pnpm -F @idrisi/web dev`
  against `make up`.

**Goal:** Make the data visible. A Next.js page renders live aircraft
over NYC, sourced from `entities` + `tracks`. **This completes the first
vertical slice: source → worker → DB → API → map.**

**Deliverables**

- `apps/web/` Next.js 14 (App Router) scaffold, replacing the Plan 00
  placeholder.
- `Map` component:
  - `maplibre-gl` with `https://demotiles.maplibre.org/style.json` (free,
    no token).
  - `deck.gl` `IconLayer` rendering aircraft positions, colored by
    altitude bin.
- tRPC client wired to `apps/api`.
- 1s polling on `tracks.recent` (replaced by push in Plan 08).
- Side panel showing clicked aircraft: callsign, altitude, velocity,
  heading, country.

**Definition of Done**

- `pnpm -F @idrisi/web dev` starts; `http://localhost:3000` shows a map.
- 1,000+ live aircraft appear within ~10s of first fetch.
- Clicking an aircraft opens the side panel with current values.
- A Playwright test asserts > 100 aircraft icons render.

**Tests**

- Vitest unit: `formatAltitude`, `formatHeading` helpers.
- Playwright E2E: `map renders aircraft` test; `/api/healthz` returns 200.
- Visual: a screenshot saved to `apps/web/tests/__screenshots__/`.

**Production-grade delta:** the platform is now demonstrable to a
non-engineer — the first moment the project is "real." This is the
README §9 Phase 1 deliverable minus realtime push.

---

## Plan 06 — Telemetry package (`packages/telemetry`) + instrumentation

**Status:** Complete for the API, worker and migrator; browser telemetry
is not built yet. Notes on what was built:

- The bootstrap is shared: `bayt-al-hikma/telemetry` (settings from
  `OTEL_*`, the common resource attributes, `withSpan`) and
  `bayt-al-hikma/telemetry-node` (starts the SDK), released in 0.5.0, so
  Ibn Majid, Nizam al-Mulk and Ibn al-Haytham reuse it. The placeholder
  `packages/telemetry` was removed.
- No automatic instrumentation: module patching does not survive the
  esbuild bundles the images run. Instead: a SERVER span and an
  `http.server.request.duration` sample per API request, `opensky.fetch` →
  `opensky.upsert`, `usgs.fetch`, `alerts.evaluate`, one `db.migrate` span
  per applied migration, and the counters `opensky.records_ingested_total`,
  `usgs.records_ingested_total`, `alerts.fired_total` plus the
  `live.clients` gauge. Postgres, Redis and outgoing HTTP calls have no
  spans of their own yet.
- Export is OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT`; with no endpoint
  set nothing is exported (so `make up` without Plan 07 stays quiet).
- `pnpm test:invariant` (also part of `pnpm lint`) fails when app or
  package code names a telemetry backend, and has a self-test that plants
  one.
- Browser telemetry (`apps/web`) moves to Plan 07, next to the Collector it
  sends to.

**Goal:** One shared OpenTelemetry bootstrap for every service, and
spans/metrics on the code paths Plans 03–05 created. The neutrality
invariant becomes enforceable repo-wide.

**Deliverables**

- `packages/telemetry/src/node.ts` — OTel Node SDK init, parameterized
  by `service.name` and `service.version`, exporting OTLP to
  `OTEL_EXPORTER_OTLP_ENDPOINT` (the Collector), with Fastify, `pg`,
  `ioredis`/BullMQ and `undici` auto-instrumentation.
- `packages/telemetry/src/browser.ts` — OTel web SDK init for page loads
  and route changes.
- `packages/telemetry/src/index.ts` re-exports.
- `apps/api/src/server.ts` and `apps/worker/src/main.ts` import from
  `@idrisi/telemetry/node` as their first line; `apps/web` initializes
  the browser SDK.
- Spans `opensky.fetch`, `opensky.upsert`, one span per migration, and the
  counter `opensky.records_ingested_total`.
- `pnpm test:invariant`: fails if `grep -ri openobserve apps packages`
  finds a match; wired into `pnpm lint` and CI.

**Definition of Done**

- API, worker and web emit OTLP via the same package.
- Resource attributes (`service.name`, `service.namespace=idrisi`,
  `deployment.environment`) are identical across apps.
- With a console/in-memory exporter, one OpenSky tick produces the
  `opensky.fetch` → `opensky.upsert` span tree.
- `pnpm test:invariant` passes, and fails on a planted match.

**Tests**

- Vitest unit test asserts the SDK sets the right resource attributes
  given env vars.
- Vitest test with an in-memory span exporter asserts the OpenSky job's
  span names and the counter.

**Production-grade delta:** observability is a workspace dependency,
not copy-pasted — and the seam that lets us swap telemetry backends
without touching a single app.

---

## Plan 07 — Observability stack: OTel Collector + OpenObserve (production-shaped)

**Status:** Complete, with three gaps noted below. Built as
[`infra/docker-compose.observability.yml`](../infra/docker-compose.observability.yml)
(OpenObserve `v1.3.0`, OTel Collector contrib `0.167.0`),
`infra/otel/collector.dev.yaml` and a stubbed `collector.prod.yaml`,
`apps/docker-compose.otel.yml` (points the app containers at the Collector),
`make obs/up|down|logs|reset|check`, and `scripts/observability-smoke.sh`,
which CI runs after `make obs/up` in the stack job. It asserts the Collector
is healthy and serves self-metrics on `:8888`, a CORS preflight from the map
passes, and API traces, worker traces, a browser `page.load` span and the
API's request histogram are all searchable in OpenObserve. Browser
telemetry (moved here from Plan 06) is `apps/web/src/lib/telemetry.ts`: one
`page.load` span per visit from navigation timing, OTLP/HTTP to the
Collector, loaded only when `NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT` is set.
The Collector config shape is a Vitest test (`infra/otel/__tests__`).
Instruments now use bayt-al-hikma 0.6's lazy counters and histograms.

App logs (Dec 30): the API's and worker's own log lines also go to the
Collector as OTLP logs (`OtlpLogStream` from bayt-al-hikma 0.19.0's
`telemetry-node`), batched beside stdout, which keeps every line; a Collector
that is down drops lines there, never in stdout. They land in OpenObserve's
`default` log stream as `idrisi-api` and `idrisi-worker`, next to the
Postgres and Redis lines, and the smoke test checks both arrive. Each line written
inside a span names its trace (`trace_id`, `span_id`): every line of an API
request carries the request's server span, and the worker's lines carry the
job's active span (`activeTraceFields` in `packages/db`), so OpenObserve opens
a log line's trace and a trace's log lines; the smoke test checks both
services' lines carry them.

Failure drill (Dec 31): `make drill` (`scripts/failure-drill.sh`, last step of
CI's stack job) stops Postgres mid-run and checks that `/healthz` answers 503,
API calls fail with 5xx and the `idrisi-api-errors` alert's own query finds
the outage; that once Postgres is back the API answers again without a
restart and `idrisi-database-errors` finds the stop. It then stops Redis and
checks the API keeps answering and the worker stays up, and that once Redis is
back the live feed accepts sockets and the worker fetches again. Then (Dec 31)
it kills the worker outright and checks Docker restarts it and it fetches
again; stops Cerbos and checks the API refuses calls once its 30 s decision
cache runs out (fails closed) and recovers when Cerbos is back; and stops
Keycloak and checks a token issued before still works while no new one can be
had, and that new tokens work once Keycloak is back. Finally (Jan 1) it waits
for OpenObserve itself to send the `idrisi-api-errors` alert for the Postgres
outage, on the alert's own once-a-minute schedule, to the development receiver
the drill listens with (the alerts are re-imported first so no silence period
from CI's test sends holds it back).

Alerts (Dec 30): `infra/observability/alerts/` holds five OpenObserve alerts,
imported by bayt-al-hikma's shared importer (0.18.0, `make obs/alerts`): API
5xx (10+ in 5 min), API p95 over 1 s (5 min, 20+ requests), worker failed spans
(5+ in 15 min), Postgres or Redis error lines (5 min), and no OpenSky or USGS
fetch for 30 min. They notify the `idrisi-alerts` webhook (development:
`make obs/alerts/listen` on :9099; production: point `OBS_ALERT_WEBHOOK_URL` at
the team's pager or chat). CI imports them against the running stack, runs
each query and fires each one through to the webhook.

Postgres and Redis logs: under `make obs/up` both containers also forward
their logs through Docker's fluentd driver to the Collector's
`fluentforward` receiver (`:24224`), which names them `idrisi-postgres` and
`idrisi-redis`; the smoke test checks both arrive. `docker compose logs`
keeps working.

Gaps: OpenObserve's image has no shell, so it has no Compose healthcheck
(readiness is polled from the host on the Collector's `:13133`); no
OpenObserve alert rules yet.

Shared stack (Dec 24): the Collector and OpenObserve now come from
bayt-al-hikma 0.12 (`infra/observability/`, which started as this plan's
files), included by `infra/docker-compose.observability.yml` with al-Idrisi's
settings in `infra/observability.env`. `infra/otel/collector.dev.yaml` and the
local dashboard script are gone; the Collector config test now checks the
shared config, and dashboards import with the shared `dashboards.mjs`. Port
variables are the shared `OBS_*_PORT` names.

Dashboards: `infra/observability/dashboards/idrisi-overview.json` (API
requests and p95 latency, worker polls and errors, database warnings and
latest log lines), imported by `make obs/up` through
the shared `dashboards.mjs`; CI imports it and runs every panel's
SQL against OpenObserve.

**Goal:** Stand up the stack that receives Plan 06's telemetry, with
healthchecks, persistent volumes, proper secrets handling, and the OTel
Collector as the project's only ingest agent.

**Deliverables**

- `infra/docker-compose.observability.yml` (picked up by `make up` once the
  Makefile lists it):
  - `openobserve` service with healthcheck, named volume, restart policy.
  - `otel-collector` service depending on OpenObserve, healthcheck, and
    self-metrics endpoint exposed.
- `infra/otel/collector.dev.yaml` and `infra/otel/collector.prod.yaml`
  separated, with the dev one shipping today and the prod one stubbed for
  Plan 17.
- `infra/observability/` for auxiliary configs (alert rules, dashboards
  exported as JSON).
- Root `Makefile` gains `obs/up`, `obs/down`, `obs/logs`, `obs/reset`.
- `scripts/observability-smoke.sh` that:
  - starts the stack plus api and worker,
  - waits for one OpenSky tick,
  - curls `http://localhost:8888/metrics` (Collector self-metrics),
  - asserts at least one trace arrived in OpenObserve via its API,
  - tears down.

**Definition of Done**

- `make obs/up` brings the stack healthy in <30s.
- `make observability-smoke` exits 0; the assertion that OTLP arrived in
  OpenObserve passes.
- The Collector config names OpenObserve; **nothing else in the repo
  does** (outside `infra/`).
- OpenObserve UI is reachable at `http://localhost:5080` and shows the
  `opensky.fetch` traces and `opensky.records_ingested_total`.
- Postgres and Redis logs are visible there too.

**Tests**

- Shell integration test (`scripts/observability-smoke.sh`).
- Vitest snapshot of the Collector config shape (exporters, pipelines,
  receivers) so accidental removal of a pipeline fails CI.

**Production-grade delta:** the substrate is now assumed-true by every
later plan. The Collector is the seam; the dev/prod config split makes
Plan 17 a one-pipeline-edit, not a refactor.

---

## Plan 08 — WebSocket fanout via Redis Streams

**Status:** Complete. Anchored to `README.md` §9 Phase 1
("WebSocket gateway pushing new positions"). Notes on what was built:

- The stream carries **position event v1** (`bayt-al-hikma/contracts`), as the
  reuse guide asks, so Nizam al-Mulk can read al-Idrisi's tracks without an
  adapter. Our entity id rides in `asset_metadata.entity_id`; the API turns
  each event into the usual `TrackPoint`.
- A **plain WebSocket** (`@fastify/websocket`, `GET /ws/tracks`) instead of
  Socket.IO: one message type, no rooms. Each API replica tails the stream
  with `XREAD BLOCK` itself, so no Socket.IO Redis adapter is needed for
  replicas to serve their own clients.
- Publishing is best-effort: a Redis outage is logged (`publish_error`) and
  the points are still stored. The browser falls back to polling while the
  feed is down and catches up with `tracks.recent` on every reconnect.
- Latency: the API's integration test connects 100 clients to a real Redis
  and asserts p95 delivery under 500 ms (in place of k6/autocannon). The
  Playwright test mocks the WebSocket and asserts a pushed aircraft appears
  within 2 s with no polling while live.
- WebSocket connection events are logged (`live tracks: client connected`);
  they move into telemetry with Plan 06.

**Goal:** Replace polling with push. The worker publishes new track rows
to Redis Streams on insert; the API fans them out; web subscribes via
Socket.IO.

**Deliverables**

- `apps/api/src/realtime/`:
  - Redis Streams consumer (`idrisi.tracks`).
  - Socket.IO server mounted on the Fastify API.
  - Redis adapter for Socket.IO so multiple API replicas share state.
- `apps/worker/src/publish.ts` — `XADD idrisi.tracks …` on every
  successful track insert.
- `apps/web/` `useLiveTracks` hook subscribes via Socket.IO.
- Backpressure: bounded stream length (`MAXLEN ~ 100000`).

**Definition of Done**

- Opening `/` shows aircraft appearing within ~1s of ingestion.
- Killing Redis stops the UI from updating; restarting resumes it.
- No polling loop in the browser; verified via DevTools Network.
- WebSocket connection events visible in the telemetry backend.

**Tests**

- Vitest: publish/consume round-trip test (in-memory Redis mock).
- Playwright: `live update arrives within 2s` test.
- k6 or autocannon smoke: 100 concurrent clients, message latency p95
  < 500ms.

**Production-grade delta:** the platform is now event-driven — the
right shape for 10K concurrent users per `README.md` §10. Completes the
README §9 Phase 1 deliverable.

---

## Plan 09 — AISStream WebSocket consumer (ships)

**Status:** Not started. Anchored to `README.md` §9 Phase 2
("AISStream WebSocket consumer").

**Goal:** Add a second source via a different transport (WebSocket), to
prove the ingestion abstraction generalizes.

**Deliverables**

- `apps/worker/src/jobs/aisstream.ts`:
  - Connects to `wss://stream.aisstream.io/v0/stream` with API key from env.
  - Subscribes to a configurable bbox.
  - Same upsert path as OpenSky (`source='aisstream'`, `external_id=mmsi`).
- AIS parser (MMSI, lat, lon, sog, cog, heading, vessel name).
- Layer toggle UI on the web (aircraft / ships).

**Definition of Done**

- Ships appear on the map after the AISStream subscription is active.
- Toggle in the UI hides/shows each layer.
- `tracks` contains rows with `source='aisstream'`.

**Tests**

- Vitest: MMSI parser against a known fixture.
- Integration: subscribe to a small bbox, assert ≥ 1 row within 60s.
- Playwright: layer toggle test.

**Production-grade delta:** second source, second transport — the
ingest subsystem is now provably general, not OpenSky-shaped.

---

## Plan 10 — NASA FIRMS + USGS pollers (fires + earthquakes)

**Status:** USGS complete; FIRMS waits for a NASA FIRMS map key
(`FIRMS_MAP_KEY`). Anchored to `README.md` §9 Phase 2. Notes on what was
built:

- The USGS parser and client are `bayt-al-hikma/usgs` (0.4.0), shared with
  Nizam al-Mulk Plan 06. The worker polls `USGS_FEED_URL` (default M2.5+,
  past week) every 5 minutes with the last ETag, so an unchanged feed costs
  a 304.
- Earthquakes are stored as entities (`source='usgs'`,
  `entity_type='earthquake'`, the USGS event id as `external_id`) with one
  track point at the epicentre and origin time, rather than in a new table:
  they then work with geofences, alert rules (`entityType: "earthquake"`),
  playback and the live stream with no extra code. A USGS revision updates
  the entity's metadata (magnitude, depth, place, status). Depth is stored
  as a negative altitude.
- The map adds layer switches (aircraft, earthquakes) and draws the week's
  earthquakes as rings sized by magnitude and coloured by age, with a
  tooltip. Clustering at low zoom is not built yet; a week of M2.5+ is a few
  hundred points.

**Goal:** Two more sources, both poller-shaped (REST, fixed cadence).
Completes the "4 simultaneous live layers" deliverable from §9 Phase 2.

**Deliverables**

- `apps/worker/src/jobs/firms.ts` — every 15 min, NASA FIRMS CSV → `news_events`-style rows or new `fires` table.
- `apps/worker/src/jobs/usgs.ts` — every 5 min, USGS GeoJSON feed → `news_events` or `earthquakes` table.
- New map layers with category-appropriate icons (fire = orange, quake = concentric rings).
- `cluster: true` for both layers at zoom < 6.

**Definition of Done**

- Fires and earthquakes appear on the map.
- Toggle in UI hides/shows each.
- Pollers are observable via OTel (`firms.fetch`, `firms.parse`,
  `firms.upsert` spans + counter `firms.records_ingested_total`).

**Tests**

- Vitest: CSV parser, GeoJSON parser with golden fixtures.
- Playwright: fire + quake layers render.

**Production-grade delta:** four feeds, three transport types (REST,
WebSocket, GeoJSON HTTP), one ingestion pattern — the abstraction is
mature.

---

## Plan 11 — Geofence CRUD + H3 evaluation

**Status:** Complete. Anchored to `README.md` §9 Phase 3. Notes on what
was built:

- Migration `0004-geofences.sql` adds `h3_covering BIGINT[]` (GIN index),
  `h3_resolution` and `updated_at`, and a validity check (a polygon that
  crosses itself is refused with a 400). The covering is
  `bayt-al-hikma` `h3.polygonCovering` at the finest resolution up to 7
  that stays under 10,000 cells (chosen from the polygon's area, so a
  continent never computes millions of cells), recomputed on every write.
- The evaluator (H3 prefilter, then `geo.pointInPolygon`) was built here and
  moved to bayt-al-hikma 0.3.0 as `bayt-al-hikma/geofence`, so Ibn Majid and
  Nizam al-Mulk reuse it. 1,000 entities × 100 geofences: well under 100 ms
  in its unit test.
- API: `geofences.list/byId/create/update/delete`, `geofences.inside`
  (database-side: H3 prefilter when the covering is at resolution 7, then
  PostGIS `ST_Covers`) and `geofences.occupancy` (every active geofence, in
  memory). "Inside" means the entity's newest point, at most 10 minutes old
  by default.
- Web: a small built-in drawing tool (click corners, name, save) rather than
  Terra Draw, with geofences drawn as a polygon layer and a live count of
  aircraft inside each.

**Goal:** Analysts can draw polygons on the map; the system tracks which
entities are inside.

**Deliverables**

- `apps/api/src/routers/geofences.ts` — CRUD via tRPC.
- `apps/web/` polygon-drawing UI (Terra Draw or `@mapbox/mapbox-gl-draw`).
- `packages/db/migrations/0004-geofences.sql` — add the `h3_covering`
  materialized column for fast containment (table + GIST index are
  already in `0001`).
- `apps/api/src/geo/contains.ts` — H3-based prefilter + PostGIS
  `ST_Contains` for exact match.

**Definition of Done**

- Drawing a geofence and saving it appears in `psql`.
- An entity whose current track point lies inside the geofence is
  reported as `inside` by the API.
- 1,000 entities × 100 geofences evaluation < 100ms (benchmarked).

**Tests**

- Vitest: H3 prefilter excludes the right cells (golden dataset).
- Vitest: PostGIS exact match against known polygons.
- Playwright: draw a polygon, save, see entities list update.

**Production-grade delta:** geospatial math is now a published contract
with a benchmark, not a one-off script.

---

## Plan 12 — Alert rules engine + notification dispatch

**Status:** Complete. Anchored to `README.md` §9 Phase 3
("Alert rules engine"; "Alert notifications"). Notes on what was built:

- Migration `0005-rules.sql`: `rules` (geofence, optional entity type,
  `enter` trigger, severity, channels, active) and `rule_presence` (who is
  inside each rule's geofence). `alerts.rule_id` now references `rules`;
  deleting a rule or geofence keeps its alerts as history.
- The evaluator (`apps/worker/src/alerts/evaluate.ts`) runs every 5 s on its
  own BullMQ schedule and uses `bayt-al-hikma/geofence` 0.3.0 over the
  stored coverings. Enter fires once; leaving and returning fires again; a
  quiet entity keeps its presence for an hour, so a gap in coverage does
  not re-alert.
- The dispatcher lives in the worker (`src/alerts/notify.ts`, next to the
  evaluator) rather than in `apps/api`: `log` and `webhook`; email later.
  Notifications go out after the transaction commits. The webhook is tested
  end to end (`src/alerts/__tests__/webhook.integration.test.ts`): the
  evaluator fires against a real schema and the notifier POSTs to a real
  HTTP server on localhost; an endpoint that answers 500 or hangs past the
  timeout is logged and never stops the evaluator.
- Toasts come over the Plan 08 WebSocket (`{"type":"alert"}` messages from
  the `idrisi.alerts` stream). The map adds an *Alert on entry* switch per
  geofence, the open alert count and the list, and *Acknowledge*.

**Goal:** When entity X enters geofence Y, an alert row is created and a
notification fires.

**Deliverables**

- `apps/worker/src/jobs/alert-evaluator.ts` — runs every 5s, evaluates
  `entities` × active `geofences` × `rules`.
- `packages/db/migrations/0005-rules.sql` — `rules` table (geofence_id,
  entity_type filter, severity, channel).
- `apps/api/src/notifications/` — dispatcher with adapters: `log`
  (default), `webhook` (POST to URL), `email` (later).
- In-app toast via Socket.IO.

**Definition of Done**

- Drawing a geofence, saving a rule "warn when any aircraft enters" —
  moving an entity into it (manually or via real traffic) produces an
  alert row and a toast.
- Alerts table grows; unacknowledged count visible on the map.

**Tests**

- Vitest: rule evaluator with synthetic state transitions.
- Playwright: rule → enter → toast → ack flow.

**Production-grade delta:** the platform now produces *decisions*, not
just data — the threshold from "dashboard" to "ops tool."

---

## Plan 13 — Historical playback + dead reckoning

**Status:** Complete. Anchored to `README.md` §9 Phase 3
("Historical playback timeline"; "Dead reckoning interpolation"). Notes on
what was built:

- The API's playback query lives on the tracks router:
  `tracks.range({fromMs, toMs, entityId?, after?, limit})`, windows of at
  most 24 h, paged by `(ts, entity_id)` (no separate `playback.ts`).
- Interpolation is `bayt-al-hikma/geo` `interpolate` (great circle); the
  heading turns the short way round, altitude and speed are linear
  (`apps/web/src/lib/playback.ts`). An aircraft shows from its first report
  until 60 s after its last.
- Web: *Playback* opens the last 1 h, 6 h or 24 h (loaded in pages of
  10,000 points, up to 300,000), with a scrubber, play/pause and 1×, 4×,
  16×, 60×. At 16× a 24 h window plays in 90 minutes. Geofence counts follow
  the played-back positions.

**Goal:** Scrub through the last 24h. Interpolate between sparse
updates (ships report every few seconds; aircraft every 30s+).

**Deliverables**

- `apps/api/src/routers/playback.ts` — `tracks.range(entityId, from, to)`.
- Dead reckoning util in `packages/h3` or a new `packages/geo`:
  - Linear interp between two `ts` for lat/lon (great-circle).
  - Bearing interpolation for heading.
- Playback UI: timeline scrubber + play/pause/speed (1×, 4×, 16×).

**Definition of Done**

- Scrubbing the timeline moves aircraft on the map.
- Play at 16× covers 24h in ~90 minutes wall time.

**Tests**

- Vitest: dead-reckoning math (golden vectors).
- Playwright: scrub to T-1h, screenshot, assert positions differ from T-0.

**Production-grade delta:** the platform supports *forensic* review, not
just live — defense/intel use case unlocked.

---

## Plan 14 — Heatmap + clustering polish

**Status:** Complete for the views; the benchmark is open. Anchored to
`README.md` §9 Phase 3 ("Heatmap visualization"). Built as
`apps/web/src/lib/density.ts`: aircraft and earthquakes each have a view
picker (Points, Heatmap, Hexagons) under their layer checkbox. Heatmap is
deck.gl's `HeatmapLayer`, hexagons its `HexagonLayer` (4 km cells for
aircraft, 150 km for earthquakes), both on one cool-to-hot ramp; earthquakes
weigh by magnitude (linear, M2 = 1, M6 = 5). Playwright switches every mode
on both layers. The hexagon view is a user pick rather than switching on by
itself below zoom 6. Real-browser check (Dec 24): the CI stack job also runs
`pnpm -F @idrisi/web e2e:live` (`apps/web/e2e-live/`, `playwright.live.config.ts`):
Chromium against the running stack with nothing mocked, waiting for real
earthquakes, checking the live feed switches on, the heatmap and hexagon views
and playback, failing on any uncaught page error, and uploading screenshots as
the `map-live-browser` artifact. Benchmark (Dec 24): `/bench` (off unless
`ENABLE_BENCH_PAGE=true`) draws N synthetic aircraft with the live map's
layers, moves them four times a second, pans the camera nonstop and measures
frame gaps; `e2e/bench.e2e.ts` runs 100,000 aircraft in each view in CI and
records fps and p95/worst frame times in `test-results/bench/results.json`
(the e2e artifact). CI draws in software (no GPU; first run: points 0.1 fps,
heatmap 1.5, hexagons 0.8), so it only fails if a view stops drawing; the 30
fps target still needs a run on real hardware. The points view then got
faster (Dec 25, `lib/aircraftLayer.ts`): positions, headings, colours and sizes
go to deck.gl as packed typed arrays filled in one loop instead of a
JavaScript call per aircraft per attribute, and above 20,000 aircraft the
heading icons give way to dots (ScatterplotLayer); the benchmark adds a
20,000-icon case. Not done: pixel-level visual regression (the CI
browser draws WebGL in software, so screenshots differ run to run) and the
100K-track 30 fps benchmark, which needs a real GPU.

**Goal:** Visual depth: HexagonLayer + HeatmapLayer for density over
time windows.

**Deliverables**

- Heatmap toggle per layer.
- HexagonLayer aggregate at zoom < 6.

**Definition of Done**

- Switching between scatter / heatmap / hex looks distinct.
- Performance: 100K tracks rendered at 30fps on a laptop.

**Tests**

- Playwright: visual regression for each mode.
- Performance budget test (Lighthouse / `performance.now()`).

**Production-grade delta:** rendering layer handles scale, the
"100K entities" claim from `README.md` §10 is benchmarked, not asserted.

---

## Plan 15 — Natural-language query bar (LLM → structured)

**Status:** Not started. Anchored to `README.md` §9 Phase 4
("OpenAI/Anthropic natural language query bar").

**Goal:** "Ships near a contested strait last 6h" → PostGIS query → map fly-to.

**Deliverables**

- `apps/api/src/routers/nlq.ts` — accepts a natural-language string,
  calls Anthropic (or OpenAI) with a tool spec describing the available
  query shapes, executes the returned filter, returns IDs + bbox.
- UI: input bar, loading state, fly-to with `map.fitBounds(bbox)`.

**Definition of Done**

- Typing the example query above zooms the map to the contested strait
  and renders matching ships.

**Tests**

- Vitest: LLM tool-call parser with fixture responses.
- Playwright: type query, assert map moved.

**Production-grade delta:** the "AI integration" line in `README.md`
§10 / §11 is real — and the LLM is **never** given SQL; only typed
shapes, which is the production-safe pattern.

---

## Plan 16 — Defense Polish: Auth.js + Cerbos + audit + classification

**Status:** Part 1 complete (audit log, roles, classification hiding, dev
"view as"); part 2: Cerbos, the API's token check and the map's sign-in done;
email links open (need a mail account). Anchored to `README.md` §9
Phase 4 (full).

Part 1, as built: migration 0006 adds `seq`, `actor`, `role` and `details` to
`audit_log` and a trigger that refuses UPDATE, DELETE and TRUNCATE for every
role. The API hashes each row with `bayt-al-hikma/audit` (0.9.0) under an
advisory lock (`apps/api/src/audit/log.ts`). A tRPC middleware writes one row,
with its outcome, for every mutation and for procedures marked audited
(`entities.byId` as `view_entity`). `audit.recent` and `audit.verify` are for
auditors and admins. Roles are in `apps/api/src/security/roles.ts`: analyst
(cleared to CONFIDENTIAL), operator (SECRET), admin (TOP SECRET), auditor
(UNCLASSIFIED, reads the log). `entities.list/byId` and `tracks.recent/range`
return only what the viewer's clearance allows; a hidden entity is NOT_FOUND.
Until sign-in, every request runs as `API_DEFAULT_ROLE`; with
`API_DEV_ROLE_SWITCHER=true` the map's dev picker
(`NEXT_PUBLIC_ENABLE_ROLE_SWITCHER`) sets it per request.

Part 2, clearance everywhere (done): the live WebSocket feed labels each
batch once (the API looks up entity and geofence classifications itself,
cached a minute, `apps/api/src/security/labels.ts`) and sends each socket only
what its role may read; anything it can't label goes to no one. The socket's
role is the default, or `?role=` with the dev switcher on. Geofences (list,
byId, inside, occupancy, update, delete), rules and alerts (list, count,
acknowledge) filter by clearance in SQL (`apps/api/src/db/readable.ts`); an
alert is as classified as the higher of its entity and geofence.

Audit rows also record the caller's IP address and browser (user agent,
trimmed to 512 characters); both are hashed when present, and left out of the
hash when unknown, so earlier rows still verify.

Cerbos (done): access decisions come from Cerbos policies in
`infra/cerbos/policies/` (`classified`: which classification codes each role
reads; `audit_log`: who reads and verifies the log), served by a Cerbos PDP
(`cerbos/cerbos:0.58.0`) that `make up` starts and the API asks over HTTP
(`CERBOS_URL`, `apps/api/src/security/authz.ts`), caching per role for 30 s
and failing closed. The policies carry their own tests (`make cerbos/test`,
run in CI), and a CI test against a real PDP checks that the API's built-in
role table (kept for unit tests and a Cerbos-less dev API) decides the same.

Changes (done): Cerbos also decides who may change things. Geofences
(`geofence`: create, update, delete) go to analysts, operators and admins at or
below their own clearance, so an operator can't create a TOP SECRET geofence
and an update needs both the old and the new label; alert rules (`rule`) and
alert acknowledgement (`alert`) go to the same three roles; auditors change
nothing. A refused change is FORBIDDEN and leaves an audit row.

Cerbos failover (done, Dec 29): `CERBOS_URL` takes several PDPs in priority
order, comma separated. `bayt-al-hikma/failover` (0.13.0) health-checks each
(`/_cerbos/health`), a decision that can't reach one or gets a 5xx moves to the
next at once, and decisions move back when the first recovers; a 4xx (our own
mistake) doesn't fail over, and with none answering access still fails closed.
The real-PDP test also runs with a dead PDP first.

Sign-in on the API (done, Dec 29): with `OIDC_ISSUER` set, every tRPC call
needs an OIDC access token (`Authorization: Bearer`) and every live-feed socket
one as `?access_token=`, checked with `bayt-al-hikma/auth` (0.15.0, from
Nizam al-Mulk): signature against the provider's published keys, issuer,
audience (`OIDC_AUDIENCE`, default `idrisi-api`) and expiry
(`apps/api/src/security/signin.ts`). The caller's role is the highest
al-Idrisi role in the token (admin, operator, analyst, auditor) and the audit
log names their username. No or a bad token is 401 (socket close 4401), a
token with no al-Idrisi role 403 (4403), a provider whose keys can't be fetched
503 (1011). The dev role switcher can't be on with sign-in. Any OIDC provider
works (Keycloak, Auth0, Entra ID, Cognito); without `OIDC_ISSUER`, requests
run as `API_DEFAULT_ROLE` as before.

The map's sign-in (done, Dec 29): `make up` runs a development Keycloak
(`keycloak/keycloak:26.8.4`, realm `infra/keycloak/realm-idrisi.json`: a user
per role plus one with no role, all with the public password `idrisi-dev`), and
the API checks its tokens (`OIDC_ISSUER` as the browser sees it, keys fetched
inside compose through `OIDC_JWKS_URL`). With `NEXT_PUBLIC_OIDC_ISSUER` set the
map shows a sign-in screen, sends the browser to the provider's own sign-in
page (authorization code with PKCE in the browser, `oidc-client-ts`; tokens in
the tab's session storage, renewed before they expire), then sends the access
token on every API call and the live feed, shows the user's name and role, and
signs out at the provider. An account with no al-Idrisi role gets a page
saying so (and Sign out) instead of a map the API would refuse. The dev "view
as" picker is never offered with sign-in. `scripts/dev-token.sh <user>` prints a token for curl (the realm's
`idrisi-cli` client, password grant, development only). CI checks 401 / 403 /
200 with real Keycloak tokens, and the real-browser test signs in on Keycloak's
page before every map test.

Why not Auth.js: the map calls the API straight from the browser, so the
browser needs the access token either way; a browser PKCE client gives it that
with no server-side session or secret, and the identity provider (Keycloak, or
Auth0, Entra ID, Cognito) owns sign-in, including email links later.

Part 2, open: email sign-in links (Keycloak can send them; needs a mail server
account).

**Goal:** Roles, immutable audit log, field-level classification.

**Deliverables**

- Sign-in on `apps/web` (built as OIDC with PKCE against Keycloak; email links later).
- Cerbos policy files for `analyst`, `operator`, `admin`, `auditor`.
- `audit_log` writer middleware on every tRPC procedure:
  - `prev_hash = sha256(prev_row.hash || row_json)` for tamper evidence.
  - Append-only DB role with no UPDATE/DELETE permission.
- Classification field on entities (shared codes from `bayt-al-hikma/classification`:
  `UNCLASSIFIED` / `CUI` / `CONFIDENTIAL` / `SECRET` / `TOP_SECRET`; migration 0003):
  redaction middleware strips higher classifications per active role.
- "View as" role switcher in dev only.

**Definition of Done**

- Logging in produces a session; UI reflects role.
- Every entity view writes an `audit_log` row with a hash that
  validates against the previous row.
- Switching role hides SECRET entities from an analyst.
- Deleting an audit_log row fails (DB role enforced).

**Tests**

- Vitest: hash chain integrity (alter a row, validation catches it).
- Vitest: classification middleware unit tests for each role.
- Playwright: login → switch role → assert redaction.

**Production-grade delta:** the platform meets the §3 standards
touchpoints (NIST 800-53, CMMC, ITAR-aware handling) at least
structurally — the kind of thing a defense reviewer expects to see.

---

## Plan 17 — Production deploy + ADRs + observability graduation

**Status:** Not started. Anchored to `README.md` §9 Phase 4
("Deploy to Fly.io/Railway/DigitalOcean"; "ADRs in `/docs/adr/`").

Images (done ahead, Jan 2): the API, worker and map images (the map's new
`apps/web/Dockerfile`, a self-contained Next.js server built with
`NEXT_OUTPUT=standalone`) are built in CI, scanned with Trivy (fails on a HIGH
or CRITICAL vulnerability with a fix available; reviewed exceptions in
`.trivyignore`), their CycloneDX SBOMs written, pushed to a registry on
localhost, signed by digest and the SBOMs attested with Sigstore's keyless
signing, then verified against this repository's workflow identity (and an
unsigned image refused): `scripts/image-scan.sh`, `scripts/image-sign.sh`, the
same setup as Ibn Majid's. `.github/workflows/images.yml`, run by hand, does the
same against GHCR for a release. `make up` runs the map image too (`web` in
`apps/docker-compose.yml`, on :3000 against the API and Keycloak), and CI's
real-browser test signs in and checks the map there, so the image CI scans and
signs is the one the browser test uses. A signed-images-only deploy rule (as
the other platforms have in their clusters) waits for Plan 17: the development
stack is Docker Compose, which has no admission control.

**Goal:** Ship it. Replace local dev with a real URL. Graduate
observability to the Grafana stack per [`observability.md`](./observability.md).

**Deliverables**

- `infra/fly.toml` or equivalent for API, worker, web.
- `infra/postgres.fly.toml` (managed) or self-host reference.
- CI: GitHub Actions workflow running `pnpm -r typecheck && pnpm -r
  test && pnpm -r e2e` on PR. (Typecheck, lint, unit and database tests
  are already in CI since Plan 03; this plan adds E2E and deploy.)
- ADRs (in `design/adr-NNNN-*.md`):
  - `adr-0001-opentelemetry-as-neutral-agent.md`
  - `adr-0002-graduation-path-openobserve-to-grafana-stack.md`
  - `adr-0003-why-h3-over-geohash.md`
  - `adr-0004-why-maplibre-over-mapbox-gl.md`
- `infra/otel/collector.prod.yaml` exporting to Loki / Tempo / Mimir.
- A README "Demo" section with GIF + URL.

**Definition of Done**

- A live URL renders the app.
- `curl https://idrisi.example/healthz` returns 200.
- Trivy / `pnpm audit` show no criticals.
- Grafana dashboard URL is included in the repo README.

**Tests**

- E2E against the deployed URL (Playwright).
- Load test (k6) at 1K concurrent users.
- SBOM generation in CI; signed images.

**Production-grade delta:** the project transitions from "works on my
machine" to "deployed, observable, auditable" — exactly the §11 resume
bullet.

---

## Production-grade dimensions, mapped

Each plan hardens at least one of the dimensions below. This is the lens
to use when reviewing whether a plan is "done."

| Dimension           | Plans that move it |
|---------------------|---|
| Ingestion           | 04, 09, 10, 12 |
| Persistence         | 01, 02, 03 |
| API surface         | 04, 08, 11, 12, 15 |
| UI / UX             | 05, 11, 13, 14, 15 |
| Real-time           | 08, 12 |
| Geospatial depth    | 01, 11, 14 |
| Observability       | 06, 07, 08, 10, 17 |
| Testing rigor       | every plan |
| Auth / RBAC / audit | 16 |
| Deployment / ops    | 00, 17 |

---

## Cross-cutting invariants (apply to every plan)

1. **Neutrality of telemetry.** No app code references OpenObserve (or
   any backend) by name. The OTel Collector is the seam. Holds from Plan
   00; enforced via a build-time grep check from Plan 06.
2. **Schema before code.** Migration files precede router/UI changes.
3. **Tests before merge.** Each plan lands with green Vitest (and
   Playwright once `apps/web` exists in Plan 05).
4. **Observability is a dependency, not an afterthought.** Plans 01–05
   log structured lines at every boundary; from Plan 06 onward every plan
   uses `@idrisi/telemetry` and emits meaningful spans/metrics/logs.
5. **Definition of Done is observable.** No plan is "done" on intent —
   it is done on a successful `curl` / UI screenshot / DB query.
6. **DRY across services.** Anything reused lives in `packages/*`.

---

## Suggested weekly cadence (8 weeks)

- **Week 1:** Plans 00, 01, 02 (toolchain + H3 + data plane).
- **Week 2:** Plans 03, 04 (schema + first real ingest).
- **Week 3:** Plans 05, 06, 07 (first demo + telemetry + observability stack).
- **Week 4:** Plans 08, 09, 10 (WebSocket fanout + multi-layer fusion).
- **Week 5:** Plans 11, 12 (geofences + alerts).
- **Week 6:** Plans 13, 14 (playback + heatmaps).
- **Week 7:** Plan 15 (NLQ), start 16.
- **Week 8:** Plan 16, 17.

This is a guide, not a contract. Some plans finish early; some need an
extra day. The order is the most important part: **first live slice,
then telemetry, data before UI, geo before alerts, defense polish last.**

---

## How to work through it

Plans are taken in order. Each one starts by reading its section here,
lands as a single pull request that meets its Definition of Done, and
flips its **Status** line to Complete in the same PR.

This sequencing — **one small, verifiable plan at a time** — is how the
project stays shippable at every step.
