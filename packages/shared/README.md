# @idrisi/shared

Pure TypeScript types shared by the API, worker and web app. No runtime
dependencies.

**Status:** row types from [Plan 03](../../design/build-roadmap.md#plan-03--core-schema--migrations-runner).

## Row types

One type per core table (README §8, `packages/db/migrations`), named after
the database's own columns so a `SELECT *` row fits without mapping:

| Table | Type | Insert type | Column list |
|---|---|---|---|
| `entities` | `EntityRow` | `NewEntity` | `ENTITY_COLUMNS` |
| `tracks` | `TrackRow` | `NewTrack` | `TRACK_COLUMNS` |
| `geofences` | `GeofenceRow` | | `GEOFENCE_COLUMNS` |
| `alerts` | `AlertRow` | | `ALERT_COLUMNS` |
| `news_events` | `NewsEventRow` | | `NEWS_EVENT_COLUMNS` |
| `audit_log` | `AuditLogRow` | | `AUDIT_LOG_COLUMNS` |

- Geometry columns are GeoJSON (`PointGeometry`, `PolygonGeometry`, `[lon, lat]`),
  which is what `ST_AsGeoJSON(geom)::json` returns. Select them that way.
- `tracks.h3_cell` is `bigint`: both database clients parse `int8` as `bigint`.
- Each column list is checked against its type by the compiler (no missing
  or extra key) and against the live table by `@idrisi/db`'s tests, so the
  types cannot drift from the schema unnoticed.
