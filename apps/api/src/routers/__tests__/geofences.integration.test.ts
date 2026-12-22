/**
 * `geofences.*` over HTTP (Fastify inject) against a throwaway, migrated
 * schema. Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import { cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";
import type { EntitySummary, GeofenceSummary, PolygonGeometry } from "@idrisi/shared";

import { createDbPool, type DbPool } from "../../db/client.js";
import { buildServer } from "../../server.js";

const url = testDatabaseUrl();
type App = Awaited<ReturnType<typeof buildServer>>;

function box(minLon: number, minLat: number, maxLon: number, maxLat: number): PolygonGeometry {
  return {
    type: "Polygon",
    coordinates: [
      [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
        [minLon, minLat],
      ],
    ],
  };
}

const JFK = box(-73.83, 40.62, -73.74, 40.67);

describe.skipIf(!url)("geofences API (throwaway schema)", { timeout: 60_000 }, () => {
  let schema: TestSchema;
  let pool: DbPool;
  let app: App;
  const ids: Record<string, string> = {};

  async function query<T>(path: string, input?: unknown) {
    const q = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.inject({ method: "GET", url: `/trpc/${path}${q}` });
    return {
      status: res.statusCode,
      data: (res.json() as { result?: { data: T } }).result?.data as T,
    };
  }
  async function mutate<T>(path: string, input: unknown) {
    const res = await app.inject({
      method: "POST",
      url: `/trpc/${path}`,
      payload: input as object,
    });
    const body = res.json() as { result?: { data: T }; error?: { message: string } };
    return { status: res.statusCode, data: body.result?.data as T, error: body.error };
  }

  beforeAll(async () => {
    schema = await createTestSchema(url ?? "", "test_api_geofences");
    pool = createDbPool({
      connectionString: url ?? "",
      max: 2,
      searchPath: [schema.schema, "public"],
    });
    app = await buildServer({ db: pool, logLevel: false });
    // At JFK, in Manhattan, and at JFK but last heard 2 hours ago.
    const seed = [
      ["atjfk", 40.6413, -73.7781, 30_000],
      ["manhattan", 40.78, -73.97, 30_000],
      ["stale", 40.65, -73.8, 2 * 3600_000],
    ] as const;
    for (const [externalId, lat, lon, ago] of seed) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO entities (external_id, source, entity_type) VALUES ($1, 'opensky', 'aircraft') RETURNING id`,
        [externalId],
      );
      ids[externalId] = rows[0]?.id as string;
      await pool.query(
        `INSERT INTO tracks (entity_id, ts, geom, h3_cell, source)
         VALUES ($1, now() - $2 * interval '1 millisecond', ST_SetSRID(ST_MakePoint($3, $4), 4326), $5, 'opensky')`,
        [ids[externalId], ago, lon, lat, cellToBigInt(latLngToCell(lat, lon)).toString()],
      );
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await schema?.drop();
  });

  let jfk: GeofenceSummary;

  it("creates a geofence with its H3 covering", async () => {
    const { status, data } = await mutate<GeofenceSummary>("geofences.create", {
      name: "JFK",
      description: "Airport",
      geom: JFK,
      classification: "FOUO",
    });
    expect(status).toBe(200);
    jfk = data;
    expect(data).toMatchObject({
      name: "JFK",
      description: "Airport",
      classification: "CUI",
      active: true,
      h3_resolution: 7,
      geom: JFK,
    });
    expect(data.h3_cell_count).toBeGreaterThan(0);
    const { rows } = await pool.query(`SELECT name FROM geofences`);
    expect(rows).toEqual([{ name: "JFK" }]);
  });

  it("lists and reads it back", async () => {
    expect((await query<GeofenceSummary[]>("geofences.list")).data.map((g) => g.id)).toEqual([
      jfk.id,
    ]);
    expect((await query<GeofenceSummary>("geofences.byId", { id: jfk.id })).data.name).toBe("JFK");
  });

  it("reports the recently seen entity inside as inside, exactly (PostGIS)", async () => {
    const { data } = await query<{ entities: EntitySummary[] }>("geofences.inside", { id: jfk.id });
    expect(data.entities.map((e) => e.external_id)).toEqual(["atjfk"]);
    const older = await query<{ entities: EntitySummary[] }>("geofences.inside", {
      id: jfk.id,
      seenWithinMs: 3 * 3600_000,
    });
    expect(older.data.entities.map((e) => e.external_id).sort()).toEqual(["atjfk", "stale"]);
  });

  it("gives the same answer from the in-memory index (occupancy)", async () => {
    await mutate("geofences.create", { name: "Manhattan", geom: box(-74.02, 40.7, -73.93, 40.88) });
    const { data } =
      await query<{ geofenceId: string; entityIds: string[] }[]>("geofences.occupancy");
    const byId = Object.fromEntries(data.map((o) => [o.geofenceId, o.entityIds]));
    expect(byId[jfk.id]).toEqual([ids["atjfk"]]);
    expect(Object.values(byId).flat().sort()).toEqual([ids["atjfk"], ids["manhattan"]].sort());
  });

  it("moves the covering with the polygon on update, and can deactivate", async () => {
    const moved = await mutate<GeofenceSummary>("geofences.update", {
      id: jfk.id,
      geom: box(-74.0, 40.77, -73.95, 40.8),
    });
    expect(moved.status).toBe(200);
    const inside = await query<{ entities: EntitySummary[] }>("geofences.inside", { id: jfk.id });
    expect(inside.data.entities.map((e) => e.external_id)).toEqual(["manhattan"]);

    await mutate("geofences.update", { id: jfk.id, active: false });
    const active = await query<GeofenceSummary[]>("geofences.list", { activeOnly: true });
    expect(active.data.map((g) => g.name)).toEqual(["Manhattan"]);
  });

  it("rejects a polygon that crosses itself, an open ring and too few corners", async () => {
    const bowtie = {
      type: "Polygon",
      coordinates: [
        [
          [-74, 40.6],
          [-73.9, 40.7],
          [-74, 40.7],
          [-73.9, 40.6],
          [-74, 40.6],
        ],
      ],
    };
    const crossed = await mutate("geofences.create", { name: "bowtie", geom: bowtie });
    expect(crossed.status).toBe(400);
    expect(crossed.error?.message).toMatch(/not valid/);
    const open = await mutate("geofences.create", {
      name: "open",
      geom: { type: "Polygon", coordinates: [JFK.coordinates[0]?.slice(0, 4)] },
    });
    expect(open.status).toBe(400);
    const line = await mutate("geofences.create", {
      name: "line",
      geom: {
        type: "Polygon",
        coordinates: [
          [
            [-74, 40.6],
            [-73.9, 40.7],
            [-74, 40.6],
            [-74, 40.6],
          ],
        ],
      },
    });
    expect(line.status).toBe(400);
  });

  it("deletes, then answers not found", async () => {
    const { data } = await mutate<{ deleted: boolean }>("geofences.delete", { id: jfk.id });
    expect(data.deleted).toBe(true);
    expect((await query("geofences.byId", { id: jfk.id })).status).toBe(404);
    expect((await mutate("geofences.delete", { id: jfk.id })).status).toBe(404);
  });
});
