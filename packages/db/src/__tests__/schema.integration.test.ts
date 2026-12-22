import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cellToBigInt, bigIntToCell, latLngToCell } from "bayt-al-hikma/h3";
import type { EntityRow, TrackRow } from "@idrisi/shared";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "../testing.js";

const url = testDatabaseUrl();

/** Every index the planner chose, from `EXPLAIN (FORMAT JSON)`. */
function indexNames(plan: unknown): string[] {
  const names: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (key === "Index Name" && typeof value === "string") names.push(value);
        else walk(value);
      }
    }
  };
  walk(plan);
  return names;
}

// Lower Manhattan.
const POINT = { lat: 40.7128, lon: -74.006 };

describe.skipIf(!url)("core schema (throwaway schema)", { timeout: 60_000 }, () => {
  let db: TestSchema;
  let entity: EntityRow;
  let cell: string;

  beforeAll(async () => {
    db = await createTestSchema(url ?? "", "test_schema");
    const { sql } = db;
    [entity] = (await sql<EntityRow[]>`
      INSERT INTO entities (external_id, source, entity_type, callsign)
      VALUES ('a1b2c3', 'opensky', 'aircraft', 'TEST123')
      RETURNING *`) as unknown as [EntityRow];

    cell = latLngToCell(POINT.lat, POINT.lon);
    await sql`
      INSERT INTO tracks (entity_id, ts, geom, altitude_m, velocity_mps, heading_deg, h3_cell, source)
      VALUES (${entity.id}, now(), ST_SetSRID(ST_MakePoint(${POINT.lon}, ${POINT.lat}), 4326),
              10000, 230.5, 90, ${cellToBigInt(cell).toString()}::bigint, 'opensky')`;
  });

  afterAll(async () => {
    await db?.drop();
  });

  it("fills an entity's defaults", () => {
    expect(entity.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(entity.classification).toBe("UNCLASSIFIED");
    expect(entity.metadata).toEqual({});
    expect(entity.created_at).toBeInstanceOf(Date);
  });

  it("keeps one entity per (source, external_id)", async () => {
    await expect(
      db.sql`INSERT INTO entities (external_id, source, entity_type) VALUES ('a1b2c3', 'opensky', 'aircraft')`,
    ).rejects.toThrow(/duplicate key/);
  });

  it("stores the track's H3 cell (Plan 01 helper) and it matches the point", async () => {
    const [track] = await db.sql<(TrackRow & { lat: number; lon: number })[]>`
      SELECT *, ST_AsGeoJSON(geom)::json AS geom, ST_Y(geom) AS lat, ST_X(geom) AS lon
      FROM tracks WHERE entity_id = ${entity.id}`;
    expect(track).toBeDefined();
    if (!track) return;
    expect(typeof track.h3_cell).toBe("bigint");
    expect(bigIntToCell(track.h3_cell as bigint)).toBe(cell);
    expect(latLngToCell(track.lat, track.lon)).toBe(cell);
    expect(track.geom).toEqual({ type: "Point", coordinates: [POINT.lon, POINT.lat] });
    expect(track.ts).toBeInstanceOf(Date);
  });

  it("puts track rows in TimescaleDB chunks", async () => {
    const [row] = await db.sql<{ n: bigint }[]>`
      SELECT count(*) AS n FROM timescaledb_information.chunks
      WHERE hypertable_schema = ${db.schema} AND hypertable_name = 'tracks'`;
    expect(row?.n).toBeGreaterThanOrEqual(1n);
  });

  // With one row the planner would rather scan the table, so sequential
  // scans are disabled to ask: can these queries use the indexes at all?
  async function explain(query: string): Promise<string[]> {
    return db.sql.begin(async (tx) => {
      await tx`SET LOCAL enable_seqscan = off`;
      const rows = await tx.unsafe(`EXPLAIN (FORMAT JSON) ${query}`);
      return indexNames(rows);
    });
  }

  it("uses the GIST index for a bounding-box query", async () => {
    const used = await explain(
      "SELECT entity_id FROM tracks WHERE geom && ST_MakeEnvelope(-74.1, 40.6, -73.9, 40.8, 4326)",
    );
    expect(used.some((name) => name.endsWith("tracks_geom_gist"))).toBe(true);
  });

  it("uses the H3 index for a cell lookup", async () => {
    const used = await explain(
      `SELECT entity_id FROM tracks WHERE h3_cell = ${cellToBigInt(cell).toString()}`,
    );
    expect(used.some((name) => name.endsWith("tracks_h3"))).toBe(true);
  });

  it("cascades an entity delete to its tracks", async () => {
    const [other] = await db.sql<EntityRow[]>`
      INSERT INTO entities (external_id, source, entity_type) VALUES ('ffff00', 'opensky', 'aircraft') RETURNING *`;
    if (!other) throw new Error("insert returned no row");
    await db.sql`
      INSERT INTO tracks (entity_id, ts, geom, source)
      VALUES (${other.id}, now(), ST_SetSRID(ST_MakePoint(0, 0), 4326), 'opensky')`;
    await db.sql`DELETE FROM entities WHERE id = ${other.id}`;
    const [left] = await db.sql<
      { n: bigint }[]
    >`SELECT count(*) AS n FROM tracks WHERE entity_id = ${other.id}`;
    expect(left?.n).toBe(0n);
  });
});
