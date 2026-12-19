# @idrisi/api

Node.js + Fastify + tRPC API: ingestion endpoints, entity and track queries, and the Socket.IO realtime gateway (README §7).

**Status:** server and the `entities` / `tracks` routers from
[Plan 04](../../design/build-roadmap.md#plan-04--opensky-fetcher-bullmq-scheduled-job--entities-api);
database client from Plan 03. Copy `.env.example` to `.env` for local settings.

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

Input is tRPC's GET form, URL-encoded JSON:

```sh
curl 'http://localhost:4000/trpc/entities.list?input=%7B%22limit%22%3A5%7D'   # {"limit":5}
```

On the wire, timestamps are ISO strings, `h3_cell` is the H3 index as hex, and
`geom` is a GeoJSON point. The types are `EntitySummary` and `TrackPoint` in
`@idrisi/shared`; web clients can import `AppRouter` from `src/routers/index.ts`.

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
