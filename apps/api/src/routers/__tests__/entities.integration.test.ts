/**
 * `entities.*` and `tracks.*` over HTTP (Fastify inject) against the real
 * schema in a throwaway, migrated schema. Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import { cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";
import type { EntitySummary, TrackPoint } from "@idrisi/shared";

import { createDbPool, type DbPool } from "../../db/client.js";
import { buildServer } from "../../server.js";

const url = testDatabaseUrl();
type App = Awaited<ReturnType<typeof buildServer>>;

describe.skipIf(!url)("entities + tracks API (throwaway schema)", { timeout: 60_000 }, () => {
  let schema: TestSchema;
  let pool: DbPool;
  let app: App;
  const ids: Record<string, string> = {};
  const now = Date.now();
  const at = (agoMs: number) => new Date(now - agoMs);

  async function call<T>(path: string, input?: unknown): Promise<{ status: number; data: T }> {
    const query = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.inject({ method: "GET", url: `/trpc/${path}${query}` });
    const body = res.json() as { result?: { data: T } };
    return { status: res.statusCode, data: body.result?.data as T };
  }

  beforeAll(async () => {
    schema = await createTestSchema(url ?? "", "test_api_routes");
    pool = createDbPool({
      connectionString: url ?? "",
      max: 2,
      searchPath: [schema.schema, "public"],
    });
    app = await buildServer({ db: pool, logLevel: false });

    const seed = [
      // external_id, callsign, points (ms ago, lat, lon, altitude)
      [
        "a4b2c1",
        "DAL1234",
        [
          [90_000, 40.64, -73.78, 1000],
          [30_000, 40.66, -73.75, 1800],
        ],
      ],
      ["4b1805", "SWR15", [[20_000, 40.75, -73.9, 10668]]],
      ["c0ffee", null, [[3 * 3600_000, 40.8, -74.0, 7000]]],
      ["000000", "NOPTS", []],
    ] as const;
    for (const [externalId, callsign, points] of seed) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO entities (external_id, source, entity_type, callsign, metadata)
         VALUES ($1, 'opensky', 'aircraft', $2, '{"origin_country":"United States"}') RETURNING id`,
        [externalId, callsign],
      );
      const id = rows[0]?.id as string;
      ids[externalId] = id;
      for (const [ago, lat, lon, alt] of points) {
        await pool.query(
          `INSERT INTO tracks (entity_id, ts, geom, altitude_m, velocity_mps, heading_deg, h3_cell, source)
           VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5, 100, 45, $6, 'opensky')`,
          [id, at(ago), lon, lat, alt, cellToBigInt(latLngToCell(lat, lon)).toString()],
        );
      }
    }
    // Another source, to check the filter.
    await pool.query(
      `INSERT INTO entities (external_id, source, entity_type) VALUES ('366999712', 'aisstream', 'vessel')`,
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await schema?.drop();
  });

  it("GET /healthz answers 200", async () => {
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
  });

  it("entities.list returns every entity, newest position first, with its last track", async () => {
    const { status, data } = await call<EntitySummary[]>("entities.list");
    expect(status).toBe(200);
    // Newest position first; entities without points come last (by id).
    expect(data.slice(0, 3).map((e) => e.external_id)).toEqual(["4b1805", "a4b2c1", "c0ffee"]);
    expect(
      data
        .slice(3)
        .map((e) => e.external_id)
        .sort(),
    ).toEqual(["000000", "366999712"]);
    expect(data).toHaveLength(5);

    const dal = data.find((e) => e.external_id === "a4b2c1");
    expect(dal).toMatchObject({
      id: ids["a4b2c1"],
      source: "opensky",
      entity_type: "aircraft",
      callsign: "DAL1234",
      classification: "UNCLASSIFIED",
      metadata: { origin_country: "United States" },
    });
    expect(dal?.last_track).toEqual({
      entity_id: ids["a4b2c1"],
      ts: at(30_000).toISOString(),
      geom: { type: "Point", coordinates: [-73.75, 40.66] },
      altitude_m: 1800,
      velocity_mps: 100,
      heading_deg: 45,
      accuracy_m: null,
      h3_cell: latLngToCell(40.66, -73.75),
      source: "opensky",
    });
    expect(data.find((e) => e.external_id === "000000")?.last_track).toBeNull();
  });

  it("entities.list filters by source, type, recency and limit", async () => {
    const aircraft = await call<EntitySummary[]>("entities.list", {
      source: "opensky",
      entityType: "aircraft",
    });
    expect(aircraft.data).toHaveLength(4);

    const recent = await call<EntitySummary[]>("entities.list", { seenWithinMs: 60_000 });
    expect(recent.data.map((e) => e.external_id)).toEqual(["4b1805", "a4b2c1"]);

    const one = await call<EntitySummary[]>("entities.list", { limit: 1 });
    expect(one.data.map((e) => e.external_id)).toEqual(["4b1805"]);
  });

  it("entities.byId returns one entity, 404 for an unknown id", async () => {
    const found = await call<EntitySummary>("entities.byId", { id: ids["4b1805"] });
    expect(found.status).toBe(200);
    expect(found.data.callsign).toBe("SWR15");
    expect(found.data.last_track?.altitude_m).toBe(10668);

    const missing = await app.inject({
      method: "GET",
      url: `/trpc/entities.byId?input=${encodeURIComponent(JSON.stringify({ id: "00000000-0000-4000-8000-000000000000" }))}`,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("tracks.recent returns an entity's points after sinceMs, oldest first", async () => {
    const all = await call<TrackPoint[]>("tracks.recent", {
      entityId: ids["a4b2c1"],
      sinceMs: now - 120_000,
    });
    expect(all.data.map((p) => p.ts)).toEqual([at(90_000).toISOString(), at(30_000).toISOString()]);
    expect(all.data[0]?.geom).toEqual({ type: "Point", coordinates: [-73.78, 40.64] });

    const later = await call<TrackPoint[]>("tracks.recent", {
      entityId: ids["a4b2c1"],
      sinceMs: now - 60_000,
    });
    expect(later.data).toHaveLength(1);
  });

  it("tracks.recent defaults to the last 5 minutes across every entity, and pages by ts", async () => {
    const recent = await call<TrackPoint[]>("tracks.recent");
    expect(recent.data.map((p) => p.entity_id)).toEqual([
      ids["a4b2c1"],
      ids["a4b2c1"],
      ids["4b1805"],
    ]);

    const page1 = await call<TrackPoint[]>("tracks.recent", { limit: 2 });
    expect(page1.data).toHaveLength(2);
    const lastTs = Date.parse(page1.data[1]?.ts ?? "");
    const page2 = await call<TrackPoint[]>("tracks.recent", { sinceMs: lastTs });
    expect(page2.data.map((p) => p.entity_id)).toEqual([ids["4b1805"]]);
  });
  it("tracks.range returns a window oldest first and pages by (ts, entity)", async () => {
    const window = { fromMs: now - 100_000, toMs: now };
    const all = await call<TrackPoint[]>("tracks.range", window);
    expect(all.status).toBe(200);
    expect(all.data.map((p) => p.entity_id)).toEqual([ids["a4b2c1"], ids["a4b2c1"], ids["4b1805"]]);

    const first = await call<TrackPoint[]>("tracks.range", { ...window, limit: 2 });
    const last = first.data.at(-1) as TrackPoint;
    const next = await call<TrackPoint[]>("tracks.range", {
      ...window,
      limit: 2,
      after: { ts: last.ts, entityId: last.entity_id },
    });
    expect([...first.data, ...next.data]).toEqual(all.data);

    const one = await call<TrackPoint[]>("tracks.range", {
      fromMs: now - 4 * 3600_000,
      toMs: now,
      entityId: ids["c0ffee"],
    });
    expect(one.data).toHaveLength(1);
  });

  it("tracks.range refuses a window over a day or backwards", async () => {
    expect((await call("tracks.range", { fromMs: now - 25 * 3600_000, toMs: now })).status).toBe(
      400,
    );
    expect((await call("tracks.range", { fromMs: now, toMs: now - 1 })).status).toBe(400);
  });
});
