/**
 * One fetcher tick end to end against the real schema (a throwaway,
 * migrated schema), with OpenSky's answer served from a fixture so the test
 * never depends on the live API. Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import { bigIntToCell, latLngToCell } from "bayt-al-hikma/h3";
import type { FetchStatesResult, StatesResponse } from "bayt-al-hikma/opensky";

import { STATES_EMPTY, STATES_T0, STATES_T1, T0 } from "../../opensky/__fixtures__/states-nyc.js";
import type { PublishPoints } from "../../realtime/publish.js";
import { runOpenSkyTick } from "../opensky.js";

const url = testDatabaseUrl();
const NYC = { lamin: 40.4, lomin: -74.3, lamax: 41.0, lomax: -73.6 };

describe.skipIf(!url)(
  "OpenSky tick → entities + tracks (throwaway schema)",
  { timeout: 60_000 },
  () => {
    let db: TestSchema;

    beforeAll(async () => {
      db = await createTestSchema(url ?? "", "test_worker");
    });
    afterAll(async () => {
      await db?.drop();
    });
    beforeEach(async () => {
      await db.sql`TRUNCATE entities CASCADE`;
    });

    function tick(response: StatesResponse, publish?: PublishPoints) {
      const result: FetchStatesResult = {
        kind: "ok",
        status: 200,
        response,
        rateLimitRemaining: 390,
      };
      return runOpenSkyTick({
        client: { auth: "anonymous", fetchStates: async () => result },
        sql: db.sql,
        bbox: NYC,
        resolution: 7,
        log: () => {},
        backoff: { get: async () => null, set: async () => {} },
        ...(publish ? { publish } : {}),
      });
    }

    async function counts() {
      const [row] = await db.sql<{ entities: number; tracks: number }[]>`
      SELECT (SELECT count(*)::int FROM entities) AS entities,
             (SELECT count(*)::int FROM tracks) AS tracks`;
      return row;
    }

    it("stores one row per aircraft with a position and one track point each", async () => {
      const summary = await tick(STATES_T0);
      expect(summary).toMatchObject({
        outcome: "stored",
        status: 200,
        records: 8,
        entitiesInserted: 4,
        entitiesUpdated: 0,
        tracksInserted: 4,
        skipped: { malformed: 2, no_position: 1 },
      });
      expect(await counts()).toEqual({ entities: 4, tracks: 4 });

      const [entity] = await db.sql`
      SELECT * FROM entities WHERE source = 'opensky' AND external_id = 'a4b2c1'`;
      expect(entity).toMatchObject({
        entity_type: "aircraft",
        callsign: "DAL1234",
        classification: "UNCLASSIFIED",
        metadata: { origin_country: "United States" },
      });

      const [track] = await db.sql`
      SELECT ts, ST_X(geom) AS lon, ST_Y(geom) AS lat, ST_SRID(geom) AS srid, altitude_m,
             velocity_mps, heading_deg, h3_cell, source, raw_payload
      FROM tracks WHERE entity_id = ${entity?.["id"] as string}`;
      expect(track).toMatchObject({
        ts: new Date((T0 - 1) * 1000),
        lon: -73.7781,
        lat: 40.6413,
        srid: 4326,
        source: "opensky",
      });
      expect(track?.["altitude_m"]).toBeCloseTo(1219.2, 1);
      expect(track?.["velocity_mps"]).toBeCloseTo(82.3, 1);
      expect(track?.["heading_deg"]).toBeCloseTo(41.5, 1);
      expect(bigIntToCell(track?.["h3_cell"] as bigint)).toBe(latLngToCell(40.6413, -73.7781));
      expect((track?.["raw_payload"] as Record<string, unknown>)["squawk"]).toBe("3412");
    });

    it("is idempotent: the same response again adds no rows", async () => {
      await tick(STATES_T0);
      const before = await counts();
      const again = await tick(STATES_T0);
      expect(again).toMatchObject({ entitiesInserted: 0, entitiesUpdated: 4, tracksInserted: 0 });
      expect(await counts()).toEqual(before);
    });

    it("adds new positions on the next fetch and fills in a late callsign", async () => {
      await tick(STATES_T0);
      const next = await tick(STATES_T1);
      // c0ffee is new; a1b2c3 repeated its stored position, the other four moved.
      expect(next).toMatchObject({ entitiesInserted: 1, entitiesUpdated: 4, tracksInserted: 4 });
      expect(await counts()).toEqual({ entities: 5, tracks: 8 });

      const [late] = await db.sql`SELECT callsign FROM entities WHERE external_id = 'a00001'`;
      expect(late?.["callsign"]).toBe("N123AB");

      // A null callsign later never wipes a known one.
      await tick({
        time: T0 + 60,
        states: [
          [
            "a00001",
            null,
            "United States",
            T0 + 58,
            T0 + 60,
            -73.97,
            40.62,
            310,
            false,
            51,
            11,
            0,
            null,
            330,
            null,
            false,
            0,
          ],
        ],
      });
      const [kept] = await db.sql`SELECT callsign FROM entities WHERE external_id = 'a00001'`;
      expect(kept?.["callsign"]).toBe("N123AB");
    });

    it("publishes exactly the points it stored, and none again for a repeat", async () => {
      const sent: string[] = [];
      const publish: PublishPoints = async (target, points) => {
        expect(target).toEqual({ source: "opensky", entityType: "aircraft" });
        for (const p of points) sent.push(p.observation.externalId);
        return points.length;
      };
      const first = await tick(STATES_T0, publish);
      expect(first).toMatchObject({ tracksInserted: 4, published: 4 });
      expect(sent).toHaveLength(4);
      const [row] = await db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM entities WHERE external_id IN ${db.sql(sent)}`;
      expect(row?.n).toBe(4);
      const again = await tick(STATES_T0, publish);
      expect(again).toMatchObject({ tracksInserted: 0, published: 0 });
      expect(sent).toHaveLength(4);
    });

    it("still stores the points when publishing fails", async () => {
      const logs: Record<string, unknown>[] = [];
      const summary = await runOpenSkyTick({
        client: {
          auth: "anonymous",
          fetchStates: async () => ({
            kind: "ok",
            status: 200,
            response: STATES_T0,
            rateLimitRemaining: null,
          }),
        },
        sql: db.sql,
        bbox: NYC,
        resolution: 7,
        log: (r) => logs.push(r),
        backoff: { get: async () => null, set: async () => {} },
        publish: async () => {
          throw new Error("redis down");
        },
      });
      expect(summary).toMatchObject({ outcome: "stored", tracksInserted: 4, published: 0 });
      expect(logs.at(-1)).toMatchObject({ level: "warn", publish_error: "redis down" });
      expect(await counts()).toEqual({ entities: 4, tracks: 4 });
    });

    it("uses the H3 and geometry indexes for the new rows", async () => {
      await tick(STATES_T0);
      await db.sql`ANALYZE tracks`;
      const cell = latLngToCell(40.6413, -73.7781);
      const plan = await db.sql.begin(async (tx) => {
        await tx`SET LOCAL enable_seqscan = off`;
        return tx.unsafe(
          `EXPLAIN SELECT * FROM tracks WHERE h3_cell = ${BigInt(`0x${cell}`).toString()}`,
        );
      });
      expect(plan.map((r) => String(r["QUERY PLAN"])).join("\n")).toMatch(/tracks_h3|Index/);
    });

    it("stores nothing for an empty box", async () => {
      const summary = await tick(STATES_EMPTY);
      expect(summary).toMatchObject({ outcome: "stored", records: 0, tracksInserted: 0 });
      expect(await counts()).toEqual({ entities: 0, tracks: 0 });
    });
  },
);
