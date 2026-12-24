/**
 * The live feed end to end against a real Redis: an entry XADDed to the
 * stream reaches every connected WebSocket. Runs when TEST_REDIS_URL is set.
 * Includes the Plan 08 latency smoke test: 100 clients, p95 under 500 ms.
 */
import { randomBytes } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { LiveTracksMessage } from "@idrisi/shared";

import { buildServer } from "../../server.js";
import { LIVE_TRACKS_PATH } from "../gateway.js";
import { AlertHub, TrackHub } from "../hub.js";
import { AlertStreamReader, TrackStreamReader } from "../stream.js";

const redisUrl = process.env["TEST_REDIS_URL"]?.trim() || undefined;
const ORIGIN = "http://localhost:3000";
const SECRET_ID = "5ec2e7a1-0000-4000-8000-000000000001";

function event(entityId: string, sentAt: number): string {
  return JSON.stringify({
    schema_version: 1,
    event_id: crypto.randomUUID(),
    source: "opensky",
    external_id: "a4b2c1",
    asset_type: "aircraft",
    ts: new Date().toISOString(),
    lat: 40.64,
    lon: -73.78,
    asset_metadata: { entity_id: entityId, sent_at: sentAt },
  });
}

describe.skipIf(!redisUrl)("live tracks over WebSocket (real Redis)", { timeout: 60_000 }, () => {
  const stream = `test.tracks.${randomBytes(4).toString("hex")}`;
  const alertsStream = `test.alerts.${randomBytes(4).toString("hex")}`;
  let writer: Redis;
  let reader: TrackStreamReader;
  let alertReader: AlertStreamReader;
  let app: FastifyInstance;
  let wsUrl: string;

  beforeAll(async () => {
    writer = new Redis(redisUrl ?? "");
    const hub = new TrackHub();
    reader = new TrackStreamReader({
      redis: new Redis(redisUrl ?? ""),
      stream,
      blockMs: 1000,
      onPoints: (points) => hub.publish(points),
    });
    reader.start();
    const alerts = new AlertHub();
    alertReader = new AlertStreamReader({
      redis: new Redis(redisUrl ?? ""),
      stream: alertsStream,
      blockMs: 1000,
      onAlerts: (items) => alerts.publish(items),
    });
    alertReader.start();
    app = await buildServer({
      db: { query: async () => ({ rows: [] }) } as never,
      logLevel: false,
      corsOrigins: [ORIGIN],
      viewers: { defaultRole: "analyst", devRoleSwitcher: true },
      // Plan 16: every entity below is labelled UNCLASSIFIED except SECRET_ID.
      realtime: {
        hub,
        alerts,
        labels: {
          entities: async (ids) =>
            new Map(ids.map((id) => [id, id === SECRET_ID ? "SECRET" : "UNCLASSIFIED"])),
          geofences: async (ids) => new Map(ids.map((id) => [id, "UNCLASSIFIED"])),
        },
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    wsUrl = `ws://127.0.0.1:${address.port}${LIVE_TRACKS_PATH}`;
  });

  afterAll(async () => {
    await reader?.stop();
    await alertReader?.stop();
    await app?.close();
    await writer?.del(stream, alertsStream);
    writer?.disconnect();
  });

  function open(origin = ORIGIN, role?: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      // Node's WebSocket takes headers through its options (undici).
      const url = role ? `${wsUrl}?role=${role}` : wsUrl;
      const ws = new WebSocket(url, { headers: { origin } } as never);
      ws.addEventListener("open", () => resolve(ws), { once: true });
      ws.addEventListener("error", () => reject(new Error("connect failed")), { once: true });
    });
  }

  it("pushes a stream entry to a connected client as a TrackPoint", async () => {
    const ws = await open();
    try {
      const got = new Promise<LiveTracksMessage>((resolve) =>
        ws.addEventListener("message", (m) => resolve(JSON.parse(String(m.data))), { once: true }),
      );
      // The reader starts at the stream's end; give it a moment to block on XREAD.
      await new Promise((r) => setTimeout(r, 200));
      const entityId = crypto.randomUUID();
      await writer.xadd(stream, "*", "event", event(entityId, Date.now()));
      const message = await got;
      expect(message.type).toBe("tracks");
      expect(message.points).toHaveLength(1);
      expect(message.points[0]).toMatchObject({
        entity_id: entityId,
        geom: { type: "Point", coordinates: [-73.78, 40.64] },
        source: "opensky",
      });
    } finally {
      ws.close();
    }
  });

  it("pushes a new alert as an alert message", async () => {
    const ws = await open();
    try {
      const got = new Promise<{ type: string; alert: { message: string } }>((resolve) =>
        ws.addEventListener("message", (m) => resolve(JSON.parse(String(m.data))), { once: true }),
      );
      await new Promise((r) => setTimeout(r, 200));
      await writer.xadd(
        alertsStream,
        "*",
        "alert",
        JSON.stringify({
          id: crypto.randomUUID(),
          rule_id: null,
          entity_id: null,
          geofence_id: null,
          severity: "warning",
          message: "DAL1234 entered JFK",
          context: null,
          triggered_at: new Date().toISOString(),
          acknowledged_at: null,
        }),
      );
      const message = await got;
      expect(message.type).toBe("alert");
      expect(message.alert.message).toBe("DAL1234 entered JFK");
    } finally {
      ws.close();
    }
  });

  it("sends a SECRET entity's points to an operator, not an analyst (Plan 16)", async () => {
    const analyst = await open();
    const operator = await open(ORIGIN, "operator");
    try {
      const seen = (ws: WebSocket) => {
        const ids: string[] = [];
        ws.addEventListener("message", (m) => {
          const msg = JSON.parse(String(m.data)) as LiveTracksMessage;
          if (msg.type === "tracks") ids.push(...msg.points.map((p) => p.entity_id));
        });
        return ids;
      };
      const analystIds = seen(analyst);
      const operatorIds = seen(operator);
      await new Promise((r) => setTimeout(r, 200));
      const openId = crypto.randomUUID();
      await writer.xadd(stream, "*", "event", event(SECRET_ID, Date.now()));
      await writer.xadd(stream, "*", "event", event(openId, Date.now()));
      await expect.poll(() => operatorIds.length, { timeout: 5000 }).toBe(2);
      await expect.poll(() => analystIds, { timeout: 5000 }).toEqual([openId]);
      expect(operatorIds.sort()).toEqual([SECRET_ID, openId].sort());
    } finally {
      analyst.close();
      operator.close();
    }
  });

  it("refuses a browser from another origin", async () => {
    const ws = await open("https://evil.example");
    const code = await new Promise<number>((resolve) =>
      ws.addEventListener("close", (e) => resolve(e.code), { once: true }),
    );
    expect(code).toBe(1008);
  });

  it("delivers to 100 clients with p95 latency under 500 ms", async () => {
    const clients = await Promise.all(Array.from({ length: 100 }, () => open()));
    try {
      const latencies: number[] = [];
      const rounds = 5;
      for (let round = 0; round < rounds; round += 1) {
        const arrived = clients.map(
          (ws) =>
            new Promise<void>((resolve) =>
              ws.addEventListener(
                "message",
                (m) => {
                  const msg = JSON.parse(String(m.data)) as LiveTracksMessage;
                  for (const p of msg.points) latencies.push(Date.now() - sentAt(p));
                  resolve();
                },
                { once: true },
              ),
            ),
        );
        const sent = Date.now();
        await writer.xadd(stream, "*", "event", event(`round-${round}-${sent}`, sent));
        await Promise.all(arrived);
      }
      latencies.sort((a, b) => a - b);
      const p95 = latencies[Math.floor(latencies.length * 0.95) - 1] ?? Infinity;
      expect(latencies).toHaveLength(100 * rounds);
      expect(p95).toBeLessThan(500);
    } finally {
      for (const ws of clients) ws.close();
    }
  });
});

const sentTimes = new Map<string, number>();
function sentAt(point: { entity_id: string }): number {
  // The round's entity id ends with the send time.
  const cached = sentTimes.get(point.entity_id);
  if (cached !== undefined) return cached;
  const t = Number(point.entity_id.split("-").at(-1));
  sentTimes.set(point.entity_id, t);
  return t;
}
