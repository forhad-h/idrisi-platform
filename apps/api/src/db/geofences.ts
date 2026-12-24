/**
 * Geofence storage and the queries behind `geofences.*` (Plan 11). Every
 * write recomputes the H3 covering (`bayt-al-hikma/geofence`), so the
 * prefilter always matches the polygon.
 */
import { normalizeClassification } from "bayt-al-hikma/classification";
import { readableEntity, readableGeofence, readableParam, type Readable } from "./readable.js";
import type { GeoJsonPolygon } from "bayt-al-hikma/geo";
import { bigIntToCell, cellToBigInt } from "bayt-al-hikma/h3";
import type { EntitySummary, GeofenceSummary, PolygonGeometry } from "@idrisi/shared";

import { coveringFor, type IndexedGeofence } from "bayt-al-hikma/geofence";
import { queryRows, type Queryable } from "./client.js";
import { ENTITY_SELECT, toEntitySummary, type EntitySqlRow } from "./queries.js";

interface GeofenceSqlRow {
  id: string;
  name: string;
  description: string | null;
  geom: PolygonGeometry;
  classification: string | null;
  active: boolean | null;
  created_at: Date | null;
  updated_at: Date | null;
  h3_resolution: number | null;
  h3_cell_count: number;
}

const SELECT = `SELECT id, name, description, ST_AsGeoJSON(geom)::json AS geom, classification,
  active, created_at, updated_at, h3_resolution, cardinality(h3_covering) AS h3_cell_count
  FROM geofences`;

function toSummary(row: GeofenceSqlRow): GeofenceSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    geom: row.geom,
    classification:
      row.classification === null ? null : normalizeClassification(row.classification),
    active: row.active ?? true,
    created_at: row.created_at?.toISOString() ?? null,
    updated_at: row.updated_at?.toISOString() ?? null,
    h3_resolution: row.h3_resolution,
    h3_cell_count: Number(row.h3_cell_count),
  };
}

export interface GeofenceInput {
  readonly name: string;
  readonly description?: string | null;
  readonly geom: PolygonGeometry;
  readonly classification?: string | null;
  readonly active?: boolean;
}

function coveringParams(geom: PolygonGeometry): [string, number, string] {
  const covering = coveringFor(geom as GeoJsonPolygon);
  return [
    JSON.stringify(geom),
    covering.resolution,
    `{${covering.cells.map((c) => cellToBigInt(c).toString()).join(",")}}`,
  ];
}

export async function listGeofences(
  db: Queryable,
  options: { readonly activeOnly?: boolean } & Readable = {},
): Promise<GeofenceSummary[]> {
  const rows = await queryRows<GeofenceSqlRow>(
    db,
    `${SELECT} WHERE ($1::boolean IS NOT TRUE OR active IS NOT FALSE) AND ${readableGeofence(2)}
     ORDER BY created_at, id`,
    [options.activeOnly ?? false, readableParam(options)],
  );
  return rows.map(toSummary);
}

export async function getGeofence(
  db: Queryable,
  id: string,
  options: Readable = {},
): Promise<GeofenceSummary | null> {
  const rows = await queryRows<GeofenceSqlRow>(
    db,
    `${SELECT} WHERE id = $1 AND ${readableGeofence(2)}`,
    [id, readableParam(options)],
  );
  return rows[0] ? toSummary(rows[0]) : null;
}

export async function createGeofence(
  db: Queryable,
  input: GeofenceInput,
): Promise<GeofenceSummary> {
  const [geom, resolution, cells] = coveringParams(input.geom);
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO geofences (name, description, geom, classification, active, h3_resolution, h3_covering)
     VALUES ($1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), COALESCE($4, 'UNCLASSIFIED'),
             COALESCE($5, true), $6, $7::bigint[])
     RETURNING id`,
    [
      input.name,
      input.description ?? null,
      geom,
      input.classification ? normalizeClassification(input.classification) : null,
      input.active ?? null,
      resolution,
      cells,
    ],
  );
  const created = await getGeofence(db, rows[0]?.id ?? "");
  if (!created) throw new Error("geofence vanished after insert");
  return created;
}

export async function updateGeofence(
  db: Queryable,
  id: string,
  patch: Partial<GeofenceInput>,
): Promise<GeofenceSummary | null> {
  const covering = patch.geom ? coveringParams(patch.geom) : null;
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE geofences SET
       name = COALESCE($2, name),
       description = CASE WHEN $3::boolean THEN $4 ELSE description END,
       geom = COALESCE(ST_SetSRID(ST_GeomFromGeoJSON($5), 4326), geom),
       classification = COALESCE($6, classification),
       active = COALESCE($7, active),
       h3_resolution = COALESCE($8, h3_resolution),
       h3_covering = COALESCE($9::bigint[], h3_covering),
       updated_at = now()
     WHERE id = $1
     RETURNING id`,
    [
      id,
      patch.name ?? null,
      patch.description !== undefined,
      patch.description ?? null,
      covering?.[0] ?? null,
      patch.classification ? normalizeClassification(patch.classification) : null,
      patch.active ?? null,
      covering?.[1] ?? null,
      covering?.[2] ?? null,
    ],
  );
  return rows[0] ? getGeofence(db, id) : null;
}

export async function deleteGeofence(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM geofences WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Entities whose newest point (at most `seenWithinMs` old) lies in the
 * geofence: the H3 covering prefilters when it is at the tracks' resolution
 * (7), and PostGIS `ST_Covers` decides exactly (edges count as inside).
 */
export async function entitiesInside(
  db: Queryable,
  geofenceId: string,
  seenWithinMs: number,
  options: Readable = {},
): Promise<EntitySummary[]> {
  const rows = await queryRows<EntitySqlRow>(
    db,
    `${ENTITY_SELECT}
     JOIN geofences g ON g.id = $1
     WHERE lt.ts > now() - $2::bigint * interval '1 millisecond'
       AND (g.h3_resolution IS DISTINCT FROM 7 OR lt.h3_cell = ANY (g.h3_covering))
       AND ST_Covers(g.geom, lt.geom)
       AND ${readableEntity(3)}
     ORDER BY lt.ts DESC, e.id`,
    [geofenceId, seenWithinMs, readableParam(options)],
  );
  return rows.map(toEntitySummary);
}

/** Active geofences ready for an in-memory `GeofenceIndex`. */
export async function loadIndexedGeofences(
  db: Queryable,
  options: Readable = {},
): Promise<IndexedGeofence[]> {
  const rows = await queryRows<{
    id: string;
    geom: PolygonGeometry;
    h3_resolution: number | null;
    h3_covering: string[];
  }>(
    db,
    `SELECT id, ST_AsGeoJSON(geom)::json AS geom, h3_resolution, h3_covering::text[] AS h3_covering
     FROM geofences WHERE active IS NOT FALSE AND ${readableGeofence(1)}`,
    [readableParam(options)],
  );
  return rows.map((row) => {
    const polygon = row.geom as GeoJsonPolygon;
    // A row written before 0004's covering existed is indexed on the fly.
    if (row.h3_resolution === null || row.h3_covering.length === 0) {
      return { id: row.id, polygon, covering: coveringFor(polygon) };
    }
    return {
      id: row.id,
      polygon,
      covering: {
        resolution: row.h3_resolution,
        cells: row.h3_covering.map((c) => bigIntToCell(BigInt(c))),
      },
    };
  });
}
