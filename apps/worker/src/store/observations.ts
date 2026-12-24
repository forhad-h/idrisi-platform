/**
 * Writes source observations into `entities` + `tracks` (README §8).
 *
 * Source-neutral: the OpenSky fetcher uses it today, and later fetchers
 * (AIS, FIRMS, USGS) hand it their own observations.
 *
 * Re-running a write with the same observations changes no row counts:
 * entities are upserted on `(source, external_id)`, and a track point is
 * skipped when that entity already has a point at the same `ts`. A fetch
 * that sees an aircraft whose position has not moved on (OpenSky repeats
 * the last position) therefore adds nothing.
 */
import type { Sql } from "@idrisi/db";
import type { EntitySource, EntityType, JsonObject } from "@idrisi/shared";

/** One position report for one entity, ready to store. */
export interface Observation {
  /** The source's own id (`entities.external_id`): ICAO24, MMSI, … */
  readonly externalId: string;
  readonly callsign: string | null;
  /** Merged into `entities.metadata` (new keys win). */
  readonly metadata: JsonObject;
  readonly ts: Date;
  readonly lat: number;
  readonly lon: number;
  readonly altitudeM: number | null;
  readonly velocityMps: number | null;
  readonly headingDeg: number | null;
  readonly accuracyM: number | null;
  /** `tracks.h3_cell`: the position's H3 cell as a BIGINT. */
  readonly h3Cell: bigint;
  /** `tracks.raw_payload`: the source record as received. */
  readonly raw: JsonObject;
}

export interface WriteTarget {
  readonly source: EntitySource;
  readonly entityType: EntityType;
}

export interface WriteResult {
  /** Entities created by this write. */
  readonly entitiesInserted: number;
  /** Existing entities refreshed by this write. */
  readonly entitiesUpdated: number;
  /** Track points added (points already stored are skipped). */
  readonly tracksInserted: number;
  /** The points this write added, with their entity ids (Plan 08 publishes them). */
  readonly inserted: readonly InsertedPoint[];
}

/** One track point a write added. */
export interface InsertedPoint {
  readonly entityId: string;
  readonly observation: Observation;
}

/** Rows per statement, well under Postgres's 65,535 bind parameters. */
const CHUNK = 1000;

/** Postgres errors that mean "try the whole transaction again". */
const RETRYABLE = new Set(["40P01", "40001"]); // deadlock_detected, serialization_failure

/**
 * Runs `attempt` again, up to `tries` times in all, when Postgres aborts it
 * as a deadlock or serialization failure, waiting a little longer each time.
 */
export async function retryOnConflict<T>(
  attempt: () => Promise<T>,
  tries = 4,
  baseDelayMs = 50,
): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await attempt();
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (n >= tries || !code || !RETRYABLE.has(code)) throw error;
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (n - 1) * (1 + Math.random())));
    }
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Upserts the entities and inserts their track points in one transaction.
 * Observations must have unique `externalId`s (dedupe before calling).
 */
export async function writeObservations(
  sql: Sql,
  target: WriteTarget,
  observations: readonly Observation[],
): Promise<WriteResult> {
  if (observations.length === 0) {
    return { entitiesInserted: 0, entitiesUpdated: 0, tracksInserted: 0, inserted: [] };
  }
  const seen = new Set<string>();
  for (const o of observations) {
    if (seen.has(o.externalId)) {
      throw new Error(`writeObservations: duplicate externalId ${o.externalId}`);
    }
    seen.add(o.externalId);
  }

  // The OpenSky and USGS jobs write at the same time; on a fresh database both
  // can create the same TimescaleDB chunk of `tracks` at once and Postgres
  // aborts one as a deadlock. The transaction is all-or-nothing, so retry it.
  return retryOnConflict(() =>
    sql.begin(async (tx) => {
      let entitiesInserted = 0;
      let entitiesUpdated = 0;
      let tracksInserted = 0;
      const insertedPoints: InsertedPoint[] = [];
      for (const batch of chunks(observations, CHUNK)) {
        // Arrays go over as text and are cast in SQL, so NULLs, bigints and
        // JSON keep their exact values whatever the driver's array handling.
        const entities = await tx<{ id: string; external_id: string; inserted: boolean }[]>`
        INSERT INTO entities (external_id, source, entity_type, callsign, metadata)
        SELECT v.external_id, ${target.source}, ${target.entityType}, v.callsign, v.metadata::jsonb
        FROM unnest(
          ${batch.map((o) => o.externalId)}::text[],
          ${batch.map((o) => o.callsign)}::text[],
          ${batch.map((o) => JSON.stringify(o.metadata))}::text[]
        ) AS v(external_id, callsign, metadata)
        ON CONFLICT (source, external_id) DO UPDATE SET
          callsign = COALESCE(EXCLUDED.callsign, entities.callsign),
          metadata = COALESCE(entities.metadata, '{}'::jsonb) || EXCLUDED.metadata,
          updated_at = now()
        RETURNING id, external_id, (xmax = 0) AS inserted`;

        const idOf = new Map(entities.map((e) => [e.external_id, e.id]));
        for (const e of entities) {
          if (e.inserted) entitiesInserted += 1;
          else entitiesUpdated += 1;
        }

        const ids = batch.map((o) => {
          const id = idOf.get(o.externalId);
          if (id === undefined) throw new Error(`no entity id returned for ${o.externalId}`);
          return id;
        });
        const num = (v: number | null): string | null => (v === null ? null : String(v));
        const inserted = await tx<{ entity_id: string; ts: Date }[]>`
        INSERT INTO tracks (entity_id, ts, geom, altitude_m, velocity_mps, heading_deg,
                            accuracy_m, h3_cell, source, raw_payload)
        SELECT v.entity_id::uuid, v.ts::timestamptz,
               ST_SetSRID(ST_MakePoint(v.lon::float8, v.lat::float8), 4326),
               v.altitude_m::real, v.velocity_mps::real, v.heading_deg::real,
               v.accuracy_m::real, v.h3_cell::int8, ${target.source}, v.raw_payload::jsonb
        FROM unnest(
          ${ids}::text[],
          ${batch.map((o) => o.ts.toISOString())}::text[],
          ${batch.map((o) => String(o.lon))}::text[],
          ${batch.map((o) => String(o.lat))}::text[],
          ${batch.map((o) => num(o.altitudeM))}::text[],
          ${batch.map((o) => num(o.velocityMps))}::text[],
          ${batch.map((o) => num(o.headingDeg))}::text[],
          ${batch.map((o) => num(o.accuracyM))}::text[],
          ${batch.map((o) => o.h3Cell.toString())}::text[],
          ${batch.map((o) => JSON.stringify(o.raw))}::text[]
        ) AS v(entity_id, ts, lon, lat, altitude_m, velocity_mps, heading_deg,
               accuracy_m, h3_cell, raw_payload)
        WHERE NOT EXISTS (
          SELECT 1 FROM tracks t
          WHERE t.entity_id = v.entity_id::uuid AND t.ts = v.ts::timestamptz
        )
        RETURNING entity_id, ts`;
        tracksInserted += inserted.count;
        // Each entity appears once per batch, so its id finds its observation.
        const byEntity = new Map(batch.map((o, i) => [ids[i], o]));
        for (const row of inserted) {
          const observation = byEntity.get(row.entity_id);
          if (observation) insertedPoints.push({ entityId: row.entity_id, observation });
        }
      }
      return { entitiesInserted, entitiesUpdated, tracksInserted, inserted: insertedPoints };
    }),
  );
}
