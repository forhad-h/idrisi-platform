import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import { bigIntToCell, cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";
import type { EntityRow, NewEntity, TrackRow } from "@idrisi/shared";

import { createDbPool, queryRows, type DbPool } from "../client.js";

const url = testDatabaseUrl();

// The API's pg pool against the real schema (a throwaway, migrated schema).
describe.skipIf(!url)("api db client (throwaway schema)", { timeout: 60_000 }, () => {
  let schema: TestSchema;
  let pool: DbPool;

  beforeAll(async () => {
    schema = await createTestSchema(url ?? "", "test_api");
    pool = createDbPool({
      connectionString: url ?? "",
      max: 2,
      searchPath: [schema.schema, "public"],
    });
  });

  afterAll(async () => {
    await pool?.end();
    await schema?.drop();
  });

  it("inserts an entity and a track whose h3_cell comes from bayt-al-hikma/h3", async () => {
    const aircraft: NewEntity = {
      external_id: "4b1805",
      source: "opensky",
      entity_type: "aircraft",
      callsign: "SWR15",
    };
    const [entity] = await queryRows<EntityRow>(
      pool,
      `INSERT INTO entities (external_id, source, entity_type, callsign) VALUES ($1, $2, $3, $4) RETURNING *`,
      [aircraft.external_id, aircraft.source, aircraft.entity_type, aircraft.callsign],
    );
    expect(entity?.classification).toBe("UNCLASSIFIED");

    // JFK airport.
    const lat = 40.6413;
    const lon = -73.7781;
    const cell = latLngToCell(lat, lon);
    await pool.query(
      `INSERT INTO tracks (entity_id, ts, geom, h3_cell, source)
       VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5, 'opensky')`,
      [entity?.id, new Date("2026-12-18T12:00:00Z"), lon, lat, cellToBigInt(cell).toString()],
    );

    const [track] = await queryRows<TrackRow>(
      pool,
      `SELECT entity_id, ts, ST_AsGeoJSON(geom)::json AS geom, h3_cell, source FROM tracks WHERE entity_id = $1`,
      [entity?.id],
    );
    expect(track?.h3_cell).not.toBeNull();
    expect(typeof track?.h3_cell).toBe("bigint");
    expect(bigIntToCell(track?.h3_cell as bigint)).toBe(cell);
    expect(track?.geom).toEqual({ type: "Point", coordinates: [lon, lat] });
    expect(track?.ts.toISOString()).toBe("2026-12-18T12:00:00.000Z");
  });
});
