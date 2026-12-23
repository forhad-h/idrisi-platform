/**
 * One USGS poll against a throwaway, migrated schema, with the feed served
 * from a fixture in USGS's GeoJSON shape. Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import { parseUsgsFeed, type FetchUsgsResult } from "bayt-al-hikma/usgs";

import type { PublishPoints } from "../../realtime/publish.js";
import { runUsgsTick } from "../usgs.js";

const url = testDatabaseUrl();
const T0 = Date.parse("2026-12-22T10:00:00.000Z");

function feed(magnitude: number, updated: number) {
  return parseUsgsFeed({
    type: "FeatureCollection",
    metadata: { generated: T0 },
    features: [
      {
        type: "Feature",
        id: "ak0001",
        properties: {
          mag: magnitude,
          time: T0,
          updated,
          place: "12 km SSW of Somewhere",
          url: "https://earthquake.usgs.gov/x",
        },
        geometry: { type: "Point", coordinates: [-150.1, 61.2, 35.4] },
      },
      {
        type: "Feature",
        id: "us7000b",
        properties: { mag: 6.1, time: T0 + 3_600_000, tsunami: 1 },
        geometry: { type: "Point", coordinates: [142.3, 38.1, 10] },
      },
    ],
  });
}

describe.skipIf(!url)(
  "USGS poll → entities + tracks (throwaway schema)",
  { timeout: 60_000 },
  () => {
    let db: TestSchema;
    const etag = { value: null as string | null };
    const published: string[] = [];
    const publish: PublishPoints = async (target, points) => {
      expect(target).toEqual({ source: "usgs", entityType: "earthquake" });
      published.push(...points.map((p) => p.observation.externalId));
      return points.length;
    };
    const tick = (result: FetchUsgsResult) =>
      runUsgsTick({
        fetchFeed: async () => result,
        sql: db.sql,
        resolution: 7,
        log: () => {},
        publish,
        etag,
      });

    beforeAll(async () => {
      db = await createTestSchema(url ?? "", "test_usgs");
    });
    afterAll(async () => {
      await db?.drop();
    });
    beforeEach(() => {
      published.length = 0;
    });

    it("stores each earthquake as an entity with one point, and publishes it", async () => {
      const summary = await tick({
        kind: "ok",
        status: 200,
        feed: feed(4.6, T0 + 1),
        etag: '"v1"',
      });
      expect(summary).toMatchObject({
        outcome: "stored",
        earthquakes: 2,
        entitiesInserted: 2,
        tracksInserted: 2,
        published: 2,
      });
      expect(etag.value).toBe('"v1"');
      const [quake] = await db.sql`
      SELECT e.entity_type, e.source, e.metadata, t.ts, ST_X(t.geom) AS lon, t.altitude_m
      FROM entities e JOIN tracks t ON t.entity_id = e.id WHERE e.external_id = 'ak0001'`;
      expect(quake).toMatchObject({
        entity_type: "earthquake",
        source: "usgs",
        ts: new Date(T0),
        lon: -150.1,
        metadata: {
          magnitude: 4.6,
          depth_km: 35.4,
          place: "12 km SSW of Somewhere",
          tsunami: false,
        },
      });
      expect(quake?.["altitude_m"]).toBeCloseTo(-35400, 0);
      expect(published.sort()).toEqual(["ak0001", "us7000b"]);
    });

    it("a revision updates the metadata and adds no point", async () => {
      const summary = await tick({
        kind: "ok",
        status: 200,
        feed: feed(4.8, T0 + 2),
        etag: '"v2"',
      });
      expect(summary).toMatchObject({
        entitiesInserted: 0,
        entitiesUpdated: 2,
        tracksInserted: 0,
        published: 0,
      });
      const [row] = await db.sql`SELECT metadata FROM entities WHERE external_id = 'ak0001'`;
      expect((row?.["metadata"] as Record<string, unknown>)["magnitude"]).toBe(4.8);
    });

    it("an unchanged feed (304) writes nothing", async () => {
      expect(await tick({ kind: "not_modified", status: 304 })).toMatchObject({
        outcome: "not_modified",
        tracksInserted: 0,
      });
      expect(etag.value).toBe('"v2"');
    });
  },
);
