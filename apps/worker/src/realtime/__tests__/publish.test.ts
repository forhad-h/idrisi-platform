/**
 * The realtime publisher: each stored point becomes a valid position event
 * v1, and (with TEST_REDIS_URL) lands on a capped Redis Stream.
 */
import { randomBytes } from "node:crypto";

import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parsePositionEvent } from "bayt-al-hikma/contracts";
import { latLngToCell, latLngToCellBigInt } from "bayt-al-hikma/h3";

import type { InsertedPoint } from "../../store/observations.js";
import { EVENT_FIELD, createPublisher, toPositionEvent } from "../publish.js";

const target = { source: "opensky", entityType: "aircraft" } as const;

function point(externalId: string, entityId: string): InsertedPoint {
  return {
    entityId,
    observation: {
      externalId,
      callsign: "DAL1234",
      metadata: {},
      ts: new Date("2026-12-22T12:00:00Z"),
      lat: 40.6413,
      lon: -73.7781,
      altitudeM: 1219.2,
      velocityMps: 82.3,
      headingDeg: 41.5,
      accuracyM: null,
      h3Cell: latLngToCellBigInt(40.6413, -73.7781),
      raw: {},
    },
  };
}

describe("toPositionEvent", () => {
  it("builds a valid position event v1 carrying our entity id", () => {
    const event = toPositionEvent(target, point("a4b2c1", "11111111-1111-4111-8111-111111111111"));
    const parsed = parsePositionEvent(JSON.parse(JSON.stringify(event)));
    expect(parsed.ok, parsed.ok ? "" : parsed.error).toBe(true);
    expect(event).toMatchObject({
      schema_version: 1,
      source: "opensky",
      external_id: "a4b2c1",
      asset_type: "aircraft",
      callsign: "DAL1234",
      ts: "2026-12-22T12:00:00.000Z",
      lat: 40.6413,
      lon: -73.7781,
      speed_mps: 82.3,
      heading_deg: 41.5,
      altitude_m: 1219.2,
      asset_metadata: {
        entity_id: "11111111-1111-4111-8111-111111111111",
        entity_type: "aircraft",
        h3_cell: latLngToCell(40.6413, -73.7781),
      },
    });
  });

  it("maps entity types outside the contract's asset types to other", () => {
    const event = toPositionEvent(
      { source: "usgs", entityType: "earthquake" },
      point("us7000abcd", "22222222-2222-4222-8222-222222222222"),
    );
    expect(event.asset_type).toBe("other");
  });
});

const redisUrl = process.env["TEST_REDIS_URL"]?.trim() || undefined;

describe.skipIf(!redisUrl)("createPublisher (real Redis)", { timeout: 30_000 }, () => {
  let redis: Redis;
  beforeAll(() => {
    redis = new Redis(redisUrl ?? "");
  });
  afterAll(async () => {
    redis?.disconnect();
  });

  it("adds one stream entry per point and keeps the stream capped", async () => {
    const stream = `test.tracks.${randomBytes(4).toString("hex")}`;
    try {
      const publish = createPublisher({ redis, stream, maxLen: 1000 });
      const points = Array.from({ length: 3000 }, (_, i) =>
        point(`x${i}`, "33333333-3333-4333-8333-333333333333"),
      );
      expect(await publish(target, points.slice(0, 2))).toBe(2);
      const entries = (await redis.xrange(stream, "-", "+")) as [string, string[]][];
      expect(entries).toHaveLength(2);
      const [, fields] = entries[0] ?? ["", []];
      expect(fields[0]).toBe(EVENT_FIELD);
      const parsed = parsePositionEvent(JSON.parse(fields[1] ?? "null"));
      expect(parsed.ok).toBe(true);

      await publish(target, points);
      // MAXLEN ~ trims in whole nodes: near the cap, never far over it.
      expect(await redis.xlen(stream)).toBeLessThan(1200);
      expect(await publish(target, [])).toBe(0);
    } finally {
      await redis.del(stream);
    }
  });
});
