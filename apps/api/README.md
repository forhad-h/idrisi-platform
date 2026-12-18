# @idrisi/api

Node.js + Fastify + tRPC API: ingestion endpoints, entity and track queries, and the Socket.IO realtime gateway (README §7).

**Status:** database client from [Plan 03](../../design/build-roadmap.md#plan-03--core-schema--migrations-runner);
the server and the `entities` / `tracks` routers arrive in Plan 04. Copy `.env.example` to `.env` for local settings.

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
