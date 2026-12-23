# @idrisi/api

Node.js + Fastify + tRPC API: ingestion endpoints, entity and track queries, and the realtime gateway (README §7).

**Status:** server and the `entities` / `tracks` routers from
[Plan 04](../../design/build-roadmap.md#plan-04--opensky-fetcher-bullmq-scheduled-job--entities-api);
database client from Plan 03; the live feed (`/ws/tracks`) from Plan 08. Copy `.env.example` to `.env` for local settings.

## Running it

- `make up` builds the image and serves it on `http://localhost:4000`.
- Outside Docker: `make infra/up && pnpm db:migrate`, then `pnpm -F @idrisi/api dev`.

## Endpoints

| Endpoint | Returns |
|---|---|
| `GET /healthz` | `200 {"status":"ok","db":"ok"}`, or `503` when the database does not answer within 2s. |
| `GET /trpc/entities.list` | Entities with their newest track point (`last_track`), newest first. Optional input: `source`, `entityType`, `seenWithinMs`, `limit` (default 1000, at most 5000). |
| `GET /trpc/entities.byId?input={"id":"<uuid>"}` | One entity, or a `NOT_FOUND` error. |
| `GET /trpc/tracks.recent` | Track points newer than `sinceMs` (epoch ms, default 5 minutes ago), oldest first. Optional `entityId`; without it, all entities over at most the last day. `limit` defaults to 1000, at most 10000. |
| `GET /trpc/tracks.range?input={"fromMs":…,"toMs":…}` | Points in a window of at most 24 h, oldest first, for playback (Plan 13). Optional `entityId`; page with `after` = the last point's `{"ts","entityId"}`; `limit` up to 10000. |
| `GET /trpc/geofences.list` | Geofences (`{"activeOnly":true}` for active only), oldest first. |
| `POST /trpc/geofences.create` | `{"name","geom":<GeoJSON Polygon>,"description"?,"classification"?,"active"?}`. Rings must be closed with 3+ corners; a self-crossing polygon is a 400. The H3 covering is computed on save. |
| `POST /trpc/geofences.update` / `geofences.delete` | Change any field by `id` / delete (its rules go too; its alerts stay as history). |
| `GET /trpc/geofences.inside?input={"id":"<uuid>"}` | Entities whose newest point (default: at most 10 minutes old, `seenWithinMs`) is inside, by PostGIS. |
| `GET /trpc/geofences.occupancy` | Every active geofence with the ids of the entities inside, from the in-memory H3 index. |
| `GET /trpc/rules.list`, `POST /trpc/rules.create` / `update` / `delete` | Alert rules (Plan 12): `{"name","geofenceId","entityType"?,"severity"?,"channels"?,"active"?}`. A rule fires when an entity (of `entityType`, or any) enters its geofence; the worker evaluates every 5 s. |
| `GET /trpc/alerts.list` | Alerts, newest first (`{"unacknowledgedOnly":true}`, `limit`). |
| `GET /trpc/alerts.unacknowledgedCount`, `POST /trpc/alerts.acknowledge` | Open alert count; acknowledge one by `id` (again: unchanged). |

Input is tRPC's GET form, URL-encoded JSON:

```sh
curl 'http://localhost:4000/trpc/entities.list?input=%7B%22limit%22%3A5%7D'   # {"limit":5}
```

On the wire, timestamps are ISO strings, `h3_cell` is the H3 index as hex, and
`geom` is a GeoJSON point. The types are `EntitySummary` and `TrackPoint` in
`@idrisi/shared`; web clients can import `AppRouter` from `src/routers/index.ts`.

## Live feed (Plan 08)

`GET /ws/tracks` is a plain WebSocket. The worker publishes every stored track
point to the Redis Stream `REDIS_TRACKS_STREAM` (default `idrisi.tracks`, capped at
`REDIS_TRACKS_MAXLEN` entries) as a position event v1 from `bayt-al-hikma/contracts`;
each API replica tails the stream itself (`XREAD BLOCK`) and pushes
`{"type":"tracks","points":[TrackPoint, …]}` to its clients. New alerts (Plan 12)
come the same way from `REDIS_ALERTS_STREAM` (default `idrisi.alerts`) as
`{"type":"alert","alert":AlertSummary}`. Clients send nothing.

- The feed starts at the stream's end; a client catches up with `tracks.recent` on connect.
- With `CORS_ORIGIN` set, a browser from another origin is refused (close code 1008).
- A client with more than 4 MiB unsent is closed (1013) and reconnects; a client that
  misses a ping is dropped.
- If Redis goes away the reader retries every second and carries on from the last
  entry it read; without `REDIS_URL` the API serves no live feed.

Plain WebSocket rather than Socket.IO: the browser needs one message type and no
rooms, and because every replica reads the stream itself, replicas need no
Socket.IO Redis adapter to share state.

## Database client

[`src/db/client.ts`](./src/db/client.ts) exports a `pg` pool typed against
the row types in `@idrisi/shared`:

```ts
import type { EntityRow } from "@idrisi/shared";
import { createDbPool, dbConfigFromEnv, queryRows } from "./db/client.js";

const db = createDbPool(dbConfigFromEnv()); // DATABASE_URL, DATABASE_POOL_MAX
const rows = await queryRows<EntityRow>(db, "SELECT * FROM entities WHERE source = $1", ["opensky"]);
```

`int8` comes back as `bigint` (so `tracks.h3_cell` is exact), and errors on
idle connections are logged instead of crashing the process. The schema is
applied by `pnpm db:migrate` (`packages/db`).

## Telemetry (Plan 06)

Traces and metrics go over OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT` (the
OpenTelemetry Collector) with `service.namespace=idrisi`; with no endpoint set,
nothing is exported. The SDK starts first thing in `src/main.ts`
(`bayt-al-hikma/telemetry-node`), and spans are added by hand with `withSpan`
(no module patching, which bundling would break). See the roadmap's Plan 06 notes
for the span and metric names.
