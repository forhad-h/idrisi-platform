/**
 * The alert webhook end to end: the evaluator fires against a real, migrated
 * schema and the notifier POSTs to a real HTTP server on localhost (no mocked
 * fetch). Covers delivery, an endpoint that answers 500, and one that hangs
 * past the timeout; neither failure may stop the evaluator. Runs when
 * TEST_DATABASE_URL is set.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { LogRecord } from "@idrisi/db";
import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import type { AlertSummary } from "@idrisi/shared";
import { coveringFor } from "bayt-al-hikma/geofence";
import { cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";

import { runAlertEvaluation } from "../evaluate.js";
import { createNotifier } from "../notify.js";

const url = testDatabaseUrl();
const BOX = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-73.83, 40.62],
      [-73.74, 40.62],
      [-73.74, 40.67],
      [-73.83, 40.67],
      [-73.83, 40.62],
    ] as [number, number][],
  ],
};
const INSIDE = { lat: 40.6413, lon: -73.7781 };
const OUTSIDE = { lat: 40.78, lon: -73.97 };

interface Received {
  readonly method: string;
  readonly path: string;
  readonly contentType: string | undefined;
  readonly body: { type: string; alert: AlertSummary };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (data += chunk));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

describe.skipIf(!url)("alert webhook to a real endpoint", { timeout: 60_000 }, () => {
  let db: TestSchema;
  let server: Server;
  let base = "";
  /** How the endpoint answers the next request. */
  let mode: "ok" | "fail" | "hang" = "ok";
  const received: Received[] = [];
  const logs: LogRecord[] = [];
  let entityId = "";
  let clock = 0;

  async function move(p: { lat: number; lon: number }) {
    clock += 1;
    await db.sql`
      INSERT INTO tracks (entity_id, ts, geom, h3_cell, source)
      VALUES (${entityId}, now() - interval '1 minute' + ${clock} * interval '1 second',
              ST_SetSRID(ST_MakePoint(${p.lon}, ${p.lat}), 4326),
              ${cellToBigInt(latLngToCell(p.lat, p.lon)).toString()}::bigint, 'opensky')`;
  }

  const evaluate = () =>
    runAlertEvaluation({
      sql: db.sql,
      log: (line) => logs.push(line),
      notify: createNotifier({
        enabled: ["log", "webhook"],
        webhookUrl: `${base}/hooks/idrisi`,
        log: (line) => logs.push(line),
        timeoutMs: 500,
      }),
      publish: async () => {},
    });

  /** Out of the box, then into it: one entry, so one alert. */
  async function enter() {
    await move(OUTSIDE);
    await evaluate();
    await move(INSIDE);
    return evaluate();
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      void readBody(req).then((raw) => {
        received.push({
          method: req.method ?? "",
          path: req.url ?? "",
          contentType: req.headers["content-type"],
          body: JSON.parse(raw) as Received["body"],
        });
        if (mode === "hang") return; // never answers; the notifier must give up
        res.writeHead(mode === "fail" ? 500 : 204).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    db = await createTestSchema(url ?? "", "test_webhook");
    const covering = coveringFor(BOX);
    const [g] = await db.sql<{ id: string }[]>`
      INSERT INTO geofences (name, geom, h3_resolution, h3_covering)
      VALUES ('JFK', ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(BOX)}), 4326), ${covering.resolution},
              ${covering.cells.map((c) => cellToBigInt(c).toString())}::bigint[])
      RETURNING id`;
    await db.sql`
      INSERT INTO rules (name, geofence_id, severity, channels)
      VALUES ('Anything at JFK', ${g?.id as string}, 'warning', '{webhook}')`;
    const [e] = await db.sql<{ id: string }[]>`
      INSERT INTO entities (external_id, source, entity_type, callsign)
      VALUES ('hook1', 'test', 'aircraft', 'HOOK1') RETURNING id`;
    entityId = e?.id as string;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.drop();
  });

  beforeEach(() => {
    received.length = 0;
    logs.length = 0;
  });

  it("POSTs the alert as JSON to the endpoint", async () => {
    mode = "ok";
    expect(await enter()).toMatchObject({ entered: 1 });
    expect(received).toHaveLength(1);
    const [hit] = received;
    expect(hit).toMatchObject({
      method: "POST",
      path: "/hooks/idrisi",
      contentType: "application/json",
    });
    expect(hit?.body.type).toBe("alert");
    expect(hit?.body.alert).toMatchObject({
      entity_id: entityId,
      severity: "warning",
      message: "HOOK1 entered JFK",
      acknowledged_at: null,
    });
    const [stored] = await db.sql<
      { id: string }[]
    >`SELECT id FROM alerts ORDER BY triggered_at DESC LIMIT 1`;
    expect(hit?.body.alert.id).toBe(stored?.id);
    expect(logs.filter((l) => l.msg === "alert webhook failed")).toEqual([]);
  });

  it("logs an endpoint that answers 500, and still records the alert", async () => {
    mode = "fail";
    const before =
      (await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM alerts`)[0]?.n ?? 0;
    expect(await enter()).toMatchObject({ entered: 1 });
    expect(received).toHaveLength(1);
    expect(logs).toContainEqual(
      expect.objectContaining({ level: "warn", msg: "alert webhook failed", detail: "HTTP 500" }),
    );
    const after = (await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM alerts`)[0]?.n ?? 0;
    expect(after).toBe(before + 1);
  });

  it("gives up on an endpoint that hangs, after the timeout", async () => {
    mode = "hang";
    const started = Date.now();
    expect(await enter()).toMatchObject({ entered: 1 });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(received).toHaveLength(1);
    expect(logs.find((l) => l.msg === "alert webhook failed")?.["detail"]).toMatch(
      /abort|timeout/i,
    );
  });
});
