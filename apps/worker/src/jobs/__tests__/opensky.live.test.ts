/**
 * Opt-in: one tick against the real OpenSky API and the real schema.
 *
 *   OPENSKY_LIVE=1 TEST_DATABASE_URL=postgres://idrisi:idrisi@localhost:5432/idrisi \
 *     pnpm -F @idrisi/worker test opensky.live
 *
 * Skipped by default (and in CI): it needs the network, spends one API
 * credit, and OpenSky's anonymous quota is shared per IP address. Uses
 * OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET when set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";

import { configFromEnv } from "../../config.js";
import { OpenSkyClient } from "../../opensky/client.js";
import { runOpenSkyTick } from "../opensky.js";

const url = testDatabaseUrl();
const live = process.env["OPENSKY_LIVE"] === "1";

describe.skipIf(!live || !url)("OpenSky live tick (real network)", { timeout: 60_000 }, () => {
  let db: TestSchema;
  beforeAll(async () => {
    db = await createTestSchema(url ?? "", "test_live");
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("fetches the configured box and stores what OpenSky returned", async () => {
    const { opensky, h3Resolution } = configFromEnv();
    const client = new OpenSkyClient({
      apiUrl: opensky.apiUrl,
      tokenUrl: opensky.tokenUrl,
      timeoutMs: opensky.timeoutMs,
      ...(opensky.credentials ? { credentials: opensky.credentials } : {}),
    });
    const lines: unknown[] = [];
    const summary = await runOpenSkyTick({
      client,
      sql: db.sql,
      bbox: opensky.bbox,
      resolution: h3Resolution,
      log: (r) => lines.push(r),
      backoff: { get: async () => null, set: async () => {} },
    });
    console.log(JSON.stringify(lines[0]));

    if (summary.outcome === "rate_limited") {
      console.warn("OpenSky rate-limited this address; nothing to assert beyond the 429");
      return;
    }
    expect(summary.outcome).toBe("stored");
    const [row] = await db.sql<{ entities: number; tracks: number }[]>`
      SELECT (SELECT count(*)::int FROM entities) AS entities,
             (SELECT count(*)::int FROM tracks) AS tracks`;
    expect(row?.entities).toBe(summary.entitiesInserted);
    expect(row?.tracks).toBe(summary.tracksInserted);
  });
});
