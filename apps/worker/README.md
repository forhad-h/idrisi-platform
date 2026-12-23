# @idrisi/worker

BullMQ worker that runs the scheduled source fetchers (OpenSky now; AISStream, NASA FIRMS and USGS later) and, from Plan 12, the alert evaluator.

**Status:** OpenSky fetcher from [Plan 04](../../design/build-roadmap.md#plan-04--opensky-fetcher-bullmq-scheduled-job--entities-api).
Copy `.env.example` to `.env` for local settings.

## Running it

- `make up` builds the image and runs the worker next to Postgres, Redis and the API
  (a one-shot `migrate` container applies the schema first). `make logs` follows it.
- Outside Docker: `make infra/up && pnpm db:migrate`, then `pnpm -F @idrisi/worker dev`.

Every fetch logs one JSON line with `"msg":"opensky fetch"`: the outcome
(`stored`, `rate_limited`, `backing_off`, `http_error` or `error`), the HTTP
status, the records received, the entities inserted and updated, the track
points inserted, the rows skipped and the duration.

## OpenSky

- `GET {OPENSKY_API_URL}/states/all` for `OPENSKY_BBOX` every `OPENSKY_INTERVAL_MS`
  (default New York City, every 30s). One BullMQ job scheduler, so several worker
  replicas still fetch once per interval.
- Anonymous by default. With `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` set,
  it fetches an OAuth2 token (client credentials), caches it until shortly
  before it expires, and retries once with a new token on a 401.
- On a 429 the worker stores OpenSky's retry time in Redis and skips ticks until
  then. Anonymous access (400 credits a day) covers about 3 hours at 30s; an
  account's API client (4,000 a day) covers the whole day. See `.env.example`.

## USGS earthquakes (Plan 10)

- `USGS_FEED_URL` (default the M2.5+ past-week summary feed) every `USGS_INTERVAL_MS`
  (5 minutes), with the last ETag. Parsing is `bayt-al-hikma/usgs`.
- Each earthquake is an entity (`source='usgs'`, `entity_type='earthquake'`) with
  one track point at its epicentre and origin time; a revision updates its metadata.
  One log line per poll (`usgs fetch`). `USGS_ENABLED=false` turns it off.

## Live feed and alerts

- Every stored track point is published to the Redis Stream `REDIS_TRACKS_STREAM`
  as a position event v1 (Plan 08); the API pushes it to the map.
- The alert evaluator (Plan 12) runs every `ALERT_EVAL_INTERVAL_MS` (5 s) on its
  own BullMQ schedule: for each active rule, an entity whose newest point (at most
  2 minutes old) is inside the rule's geofence, and was not before, gets an
  `alerts` row. Containment is `bayt-al-hikma/geofence` over the stored H3
  coverings; `rule_presence` remembers who is inside, so staying inside alerts
  once and leaving then returning alerts again. A quiet entity keeps its presence
  for an hour.
- After the transaction commits, each alert goes to the rule's channels that
  `NOTIFY_CHANNELS` enables (`log`, `webhook` to `NOTIFY_WEBHOOK_URL`) and to the
  Redis Stream `REDIS_ALERTS_STREAM` for the map's toasts. A failed webhook is
  logged; it never stops the evaluator.

## Code

| Path | What it does |
|---|---|
| `src/opensky/state-vector.ts` | Parses the `states/all` body and maps each state vector to an observation (callsign trimmed, ICAO24 lower-cased, H3 cell precomputed). Rows without a position are skipped and counted. |
| `src/opensky/client.ts` | HTTP client: anonymous or OAuth2, timeouts, rate-limit headers. |
| `src/store/observations.ts` | Source-neutral writer: upserts `entities` on `(source, external_id)` and inserts `tracks` points, skipping any `(entity_id, ts)` already stored, in one transaction. Re-running a fetch adds nothing. |
| `src/jobs/opensky.ts` | One tick: backoff check, fetch, parse, store, log. |
| `src/realtime/publish.ts` | Publishes stored points to the tracks stream (position event v1). |
| `src/alerts/evaluate.ts`, `notify.ts`, `publish.ts` | The alert evaluator, the notification adapters and the alerts stream. |
| `src/queue.ts` | BullMQ queue, job scheduler and worker (concurrency 1). |
| `src/main.ts` | Entry point; reads the environment (`src/config.ts`) and shuts down cleanly on SIGTERM. |

## Tests

`pnpm -F @idrisi/worker test`. The parser, client and tick use fixtures in
OpenSky's documented shape (`src/opensky/__fixtures__`), never the live API.
With `TEST_DATABASE_URL` set, a tick runs against a real database (idempotency,
updates, the H3 index); with `TEST_REDIS_URL`, the BullMQ schedule runs for real.
`OPENSKY_LIVE=1` adds one tick against the real OpenSky API.

## Telemetry (Plan 06)

Traces and metrics go over OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT` (the
OpenTelemetry Collector) with `service.namespace=idrisi`; with no endpoint set,
nothing is exported. The SDK starts first thing in `src/main.ts`
(`bayt-al-hikma/telemetry-node`), and spans are added by hand with `withSpan`
(no module patching, which bundling would break). See the roadmap's Plan 06 notes
for the span and metric names.
