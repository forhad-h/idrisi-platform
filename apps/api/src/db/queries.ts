/**
 * The read queries behind `entities.*` and `tracks.*`. Each returns wire
 * types (`@idrisi/shared` `EntitySummary` / `TrackPoint`): ISO timestamps,
 * GeoJSON points and hex H3 cells.
 */
import { normalizeClassification } from "bayt-al-hikma/classification";
import { bigIntToCell } from "bayt-al-hikma/h3";
import type { EntitySummary, JsonObject, PointGeometry, TrackPoint } from "@idrisi/shared";

import { queryRows, type Queryable } from "./client.js";

interface TrackSqlRow {
  entity_id: string;
  ts: Date;
  geom: PointGeometry;
  altitude_m: number | null;
  velocity_mps: number | null;
  heading_deg: number | null;
  accuracy_m: number | null;
  h3_cell: bigint | null;
  source: string;
}

export interface EntitySqlRow {
  id: string;
  external_id: string;
  source: string;
  entity_type: string;
  callsign: string | null;
  name: string | null;
  classification: string | null;
  metadata: JsonObject | null;
  created_at: Date | null;
  updated_at: Date | null;
  /** The newest track as JSON (`row_to_json`), or null. */
  last_track: (Omit<TrackSqlRow, "ts" | "h3_cell"> & { ts: string; h3_cell: string | null }) | null;
}

const TRACK_SELECT = `t.entity_id, t.ts, ST_AsGeoJSON(t.geom)::json AS geom, t.altitude_m,
  t.velocity_mps, t.heading_deg, t.accuracy_m, t.h3_cell, t.source`;

function h3Hex(value: bigint | string | null): string | null {
  if (value === null) return null;
  try {
    return bigIntToCell(typeof value === "bigint" ? value : BigInt(value));
  } catch {
    return null;
  }
}

export function toTrackPoint(row: TrackSqlRow): TrackPoint {
  return {
    entity_id: row.entity_id,
    ts: row.ts.toISOString(),
    geom: row.geom,
    altitude_m: row.altitude_m,
    velocity_mps: row.velocity_mps,
    heading_deg: row.heading_deg,
    accuracy_m: row.accuracy_m,
    h3_cell: h3Hex(row.h3_cell),
    source: row.source,
  };
}

export function toEntitySummary(row: EntitySqlRow): EntitySummary {
  const last = row.last_track;
  return {
    id: row.id,
    external_id: row.external_id,
    source: row.source,
    entity_type: row.entity_type,
    callsign: row.callsign,
    name: row.name,
    // Shared codes on the wire, whatever spelling a row holds (FOUO → CUI).
    classification:
      row.classification === null ? null : normalizeClassification(row.classification),
    metadata: row.metadata,
    created_at: row.created_at?.toISOString() ?? null,
    updated_at: row.updated_at?.toISOString() ?? null,
    last_track: last
      ? {
          ...last,
          // row_to_json renders timestamptz without a fixed format; normalise.
          ts: new Date(last.ts).toISOString(),
          h3_cell: h3Hex(last.h3_cell),
        }
      : null,
  };
}

// The newest point per entity: one index probe on tracks_entity_ts each.
// h3_cell goes out as text so JSON keeps all 64 bits.
export const ENTITY_SELECT = `
  SELECT e.id, e.external_id, e.source, e.entity_type, e.callsign, e.name,
         e.classification, e.metadata, e.created_at, e.updated_at,
         CASE WHEN lt.entity_id IS NULL THEN NULL ELSE json_build_object(
           'entity_id', lt.entity_id, 'ts', lt.ts, 'geom', ST_AsGeoJSON(lt.geom)::json,
           'altitude_m', lt.altitude_m, 'velocity_mps', lt.velocity_mps,
           'heading_deg', lt.heading_deg, 'accuracy_m', lt.accuracy_m,
           'h3_cell', lt.h3_cell::text, 'source', lt.source) END AS last_track
  FROM entities e
  LEFT JOIN LATERAL (
    SELECT * FROM tracks t WHERE t.entity_id = e.id ORDER BY t.ts DESC LIMIT 1
  ) lt ON true`;

/**
 * Plan 16: classification codes the viewer may read. Absent: no filter
 * (workers and scripts). Unlabelled rows count as UNCLASSIFIED.
 */
export interface Readable {
  readonly readable?: readonly string[];
}

const READABLE_ENTITY = (n: number) =>
  `($${n}::text[] IS NULL OR COALESCE(e.classification, 'UNCLASSIFIED') = ANY($${n}::text[]))`;
const READABLE_TRACK = (n: number) =>
  `($${n}::text[] IS NULL OR EXISTS (SELECT 1 FROM entities e WHERE e.id = t.entity_id
     AND COALESCE(e.classification, 'UNCLASSIFIED') = ANY($${n}::text[])))`;
const readableParam = (o: Readable) => (o.readable ? [...o.readable] : null);

export interface ListEntitiesOptions extends Readable {
  readonly source?: string;
  readonly entityType?: string;
  /** Only entities whose newest point is at most this old. */
  readonly seenWithinMs?: number;
  readonly limit: number;
}

/** Entities, most recently seen first (entities with no points last). */
export async function listEntities(
  db: Queryable,
  options: ListEntitiesOptions,
): Promise<EntitySummary[]> {
  const rows = await queryRows<EntitySqlRow>(
    db,
    `${ENTITY_SELECT}
     WHERE ($1::text IS NULL OR e.source = $1)
       AND ($2::text IS NULL OR e.entity_type = $2)
       AND ($3::bigint IS NULL OR lt.ts > now() - $3::bigint * interval '1 millisecond')
       AND ${READABLE_ENTITY(5)}
     ORDER BY lt.ts DESC NULLS LAST, e.id
     LIMIT $4`,
    [
      options.source ?? null,
      options.entityType ?? null,
      options.seenWithinMs ?? null,
      options.limit,
      readableParam(options),
    ],
  );
  return rows.map(toEntitySummary);
}

export async function getEntity(
  db: Queryable,
  id: string,
  options: Readable = {},
): Promise<EntitySummary | null> {
  const rows = await queryRows<EntitySqlRow>(
    db,
    `${ENTITY_SELECT} WHERE e.id = $1 AND ${READABLE_ENTITY(2)}`,
    [id, readableParam(options)],
  );
  const row = rows[0];
  return row ? toEntitySummary(row) : null;
}

export interface RecentTracksOptions extends Readable {
  /** One entity's points; all entities when absent. */
  readonly entityId?: string;
  /** Points strictly after this instant. */
  readonly since: Date;
  readonly limit: number;
}

/**
 * Track points after `since`, oldest first. When the result hits `limit`,
 * ask again with `since` = the last point's `ts` for the next page.
 */
export async function recentTracks(
  db: Queryable,
  options: RecentTracksOptions,
): Promise<TrackPoint[]> {
  const rows = await queryRows<TrackSqlRow>(
    db,
    `SELECT ${TRACK_SELECT}
     FROM tracks t
     WHERE t.ts > $1 AND ($2::uuid IS NULL OR t.entity_id = $2)
       AND ${READABLE_TRACK(4)}
     ORDER BY t.ts ASC, t.entity_id
     LIMIT $3`,
    [options.since, options.entityId ?? null, options.limit, readableParam(options)],
  );
  return rows.map(toTrackPoint);
}

export interface TrackRangeOptions extends Readable {
  readonly from: Date;
  readonly to: Date;
  readonly entityId?: string;
  /** Keyset paging: points strictly after this `(ts, entity_id)`. */
  readonly after?: { readonly ts: Date; readonly entityId: string };
  readonly limit: number;
}

/**
 * Track points with `from <= ts <= to`, oldest first, for playback (Plan 13).
 * Pages by `(ts, entity_id)`: pass the last point back as `after`.
 */
export async function rangeTracks(
  db: Queryable,
  options: TrackRangeOptions,
): Promise<TrackPoint[]> {
  const rows = await queryRows<TrackSqlRow>(
    db,
    `SELECT ${TRACK_SELECT}
     FROM tracks t
     WHERE t.ts >= $1 AND t.ts <= $2
       AND ($3::uuid IS NULL OR t.entity_id = $3)
       AND ($4::timestamptz IS NULL OR (t.ts, t.entity_id) > ($4::timestamptz, $5::uuid))
       AND ${READABLE_TRACK(7)}
     ORDER BY t.ts ASC, t.entity_id
     LIMIT $6`,
    [
      options.from,
      options.to,
      options.entityId ?? null,
      options.after?.ts ?? null,
      options.after?.entityId ?? null,
      options.limit,
      readableParam(options),
    ],
  );
  return rows.map(toTrackPoint);
}
