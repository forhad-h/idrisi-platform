import { describe, expect, it, vi } from "vitest";

import type { Queryable } from "../db/client.js";
import { buildServer } from "../server.js";

interface Call {
  text: string;
  values: unknown[];
}

/** A database stub that records queries and answers with `rows`. */
function stubDb(rows: unknown[] = [], fail?: Error) {
  const calls: Call[] = [];
  const db = {
    async query(text: string, values: unknown[] = []) {
      calls.push({ text, values });
      if (fail) throw fail;
      return { rows, rowCount: rows.length };
    },
  } as unknown as Queryable;
  return { db, calls };
}

const ENTITY_ID = "0b6a3c84-8f5e-4e0c-9a59-2f3b1d0e6c11";

// Plan 16: the default viewer is an analyst, who reads up to CONFIDENTIAL.
const ANALYST = ["UNCLASSIFIED", "CUI", "CONFIDENTIAL"];

describe("GET /healthz", () => {
  it("answers 200 when the database answers", async () => {
    const app = await buildServer({ db: stubDb([{ "?column?": 1 }]).db, logLevel: false });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: "ok" });
    await app.close();
  });

  it("answers 503 when the database fails", async () => {
    const app = await buildServer({
      db: stubDb([], new Error("ECONNREFUSED")).db,
      logLevel: false,
    });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "error", db: "unreachable" });
    await app.close();
  });

  it("answers 503 when the database hangs", async () => {
    const db = { query: () => new Promise(() => {}) } as unknown as Queryable;
    const app = await buildServer({ db, logLevel: false, healthTimeoutMs: 50 });
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
    await app.close();
  });
});

describe("tRPC procedures (input handling)", () => {
  it("entities.list with no input uses the default limit", async () => {
    const { db, calls } = stubDb([]);
    const app = await buildServer({ db, logLevel: false });
    const res = await app.inject({ method: "GET", url: "/trpc/entities.list" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: { data: [] } });
    expect(calls[0]?.values).toEqual([null, null, null, 1000, ANALYST]);
    await app.close();
  });

  it("entities.list passes filters through", async () => {
    const { db, calls } = stubDb([]);
    const app = await buildServer({ db, logLevel: false });
    const input = encodeURIComponent(
      JSON.stringify({ source: "opensky", entityType: "aircraft", seenWithinMs: 60000, limit: 5 }),
    );
    const res = await app.inject({ method: "GET", url: `/trpc/entities.list?input=${input}` });
    expect(res.statusCode).toBe(200);
    expect(calls[0]?.values).toEqual(["opensky", "aircraft", 60000, 5, ANALYST]);
    await app.close();
  });

  it.each([
    ["entities.list", { limit: 0 }],
    ["entities.list", { limit: 5001 }],
    ["entities.list", { surprise: true }],
    ["entities.byId", { id: "not-a-uuid" }],
    ["entities.byId", {}],
    ["tracks.recent", { entityId: "nope" }],
    ["tracks.recent", { sinceMs: -1 }],
  ])("%s rejects %j with 400", async (path, input) => {
    const { db, calls } = stubDb([]);
    const app = await buildServer({ db, logLevel: false });
    const res = await app.inject({
      method: "GET",
      url: `/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.data.code).toBe("BAD_REQUEST");
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it("entities.byId answers 404 for an unknown id", async () => {
    const app = await buildServer({ db: stubDb([]).db, logLevel: false });
    const input = encodeURIComponent(JSON.stringify({ id: ENTITY_ID }));
    const res = await app.inject({ method: "GET", url: `/trpc/entities.byId?input=${input}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.data.code).toBe("NOT_FOUND");
    await app.close();
  });

  it("tracks.recent across all entities looks back at most a day", async () => {
    const { db, calls } = stubDb([]);
    const app = await buildServer({ db, logLevel: false });
    const res = await app.inject({
      method: "GET",
      url: `/trpc/tracks.recent?input=${encodeURIComponent(JSON.stringify({ sinceMs: 0 }))}`,
    });
    expect(res.statusCode).toBe(200);
    const since = calls[0]?.values[0] as Date;
    expect(Date.now() - since.getTime()).toBeLessThanOrEqual(24 * 3600_000 + 1000);
    expect(calls[0]?.values.slice(1)).toEqual([null, 1000, ANALYST]);
    await app.close();
  });

  it("tracks.recent for one entity keeps an older sinceMs", async () => {
    const { db, calls } = stubDb([]);
    const app = await buildServer({ db, logLevel: false });
    const input = encodeURIComponent(
      JSON.stringify({ entityId: ENTITY_ID, sinceMs: 0, limit: 10 }),
    );
    await app.inject({ method: "GET", url: `/trpc/tracks.recent?input=${input}` });
    expect(calls[0]?.values).toEqual([new Date(0), ENTITY_ID, 10, ANALYST]);
    await app.close();
  });

  it("hides database errors behind a 500", async () => {
    const app = await buildServer({
      db: stubDb([], new Error("relation does not exist")).db,
      logLevel: false,
    });
    const res = await app.inject({ method: "GET", url: "/trpc/entities.list" });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.data.code).toBe("INTERNAL_SERVER_ERROR");
    await app.close();
  });

  it("allows the configured CORS origin", async () => {
    const app = await buildServer({
      db: stubDb([]).db,
      logLevel: false,
      corsOrigins: ["http://localhost:3000"],
    });
    const res = await app.inject({
      method: "GET",
      url: "/trpc/entities.list",
      headers: { origin: "http://localhost:3000" },
    });
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    await app.close();
  });
});

describe("log lines to a second sink (Plan 07: OTLP logs)", () => {
  it("sends each log line there as well as to stdout", async () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const sent: string[] = [];
    const app = await buildServer({
      db: stubDb([{ "?column?": 1 }]).db,
      logLevel: "info",
      logStream: { write: (chunk: string) => sent.push(chunk) },
    });
    try {
      // A healthy /healthz logs at debug; any other request logs at info.
      await app.inject({ method: "GET", url: "/trpc/entities.list" });
      await app.close();
      const lines = sent
        .join("")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(lines.length).toBeGreaterThan(0);
      expect(
        lines.every((l) => l["service"] === "idrisi-api" && typeof l["msg"] === "string"),
      ).toBe(true);
      expect(out).toHaveBeenCalled();
    } finally {
      out.mockRestore();
    }
  });
});
