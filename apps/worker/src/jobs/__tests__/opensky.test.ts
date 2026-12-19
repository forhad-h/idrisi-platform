import { describe, expect, it } from "vitest";

import type { LogRecord, Sql } from "@idrisi/db";

import { parseBbox } from "../../opensky/bbox.js";
import type { FetchStatesResult } from "../../opensky/client.js";
import { DEFAULT_RATE_LIMIT_BACKOFF_MS, runOpenSkyTick, type BackoffStore } from "../opensky.js";

const NYC = parseBbox("40.4,-74.3,41.0,-73.6");
const NOW = Date.parse("2026-12-18T12:00:00Z");

function memoryBackoff(initial: number | null = null): BackoffStore & { value: number | null } {
  const store = {
    value: initial,
    async get() {
      return store.value;
    },
    async set(until: number) {
      store.value = until;
    },
  };
  return store;
}

function setup(result: FetchStatesResult | Error, backoff = memoryBackoff()) {
  const logs: LogRecord[] = [];
  let calls = 0;
  const deps = {
    client: {
      auth: "anonymous" as const,
      async fetchStates() {
        calls += 1;
        if (result instanceof Error) throw result;
        return result;
      },
    },
    // These paths never reach the database; the stored path is covered by
    // the integration tests against a real schema.
    sql: {} as Sql,
    bbox: NYC,
    resolution: 7,
    log: (r: LogRecord) => logs.push(r),
    backoff,
    now: () => NOW,
  };
  return { deps, logs, backoff, calls: () => calls };
}

describe("runOpenSkyTick", () => {
  it("backs off for OpenSky's retry-after on a 429 and logs one warn line", async () => {
    const { deps, logs, backoff } = setup({
      kind: "rate_limited",
      status: 429,
      retryAfterSeconds: 600,
      rateLimitRemaining: 0,
    });
    const summary = await runOpenSkyTick(deps);
    expect(summary).toMatchObject({ outcome: "rate_limited", status: 429, records: 0 });
    expect(backoff.value).toBe(NOW + 600_000);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: "warn",
      msg: "opensky fetch",
      outcome: "rate_limited",
      status: 429,
      retry_at: "2026-12-18T12:10:00.000Z",
      auth: "anonymous",
    });
  });

  it("uses a default backoff when the 429 has no header", async () => {
    const { deps, backoff } = setup({
      kind: "rate_limited",
      status: 429,
      retryAfterSeconds: null,
      rateLimitRemaining: null,
    });
    await runOpenSkyTick(deps);
    expect(backoff.value).toBe(NOW + DEFAULT_RATE_LIMIT_BACKOFF_MS);
  });

  it("skips the request while backing off", async () => {
    const { deps, logs, calls } = setup(new Error("must not fetch"), memoryBackoff(NOW + 1000));
    const summary = await runOpenSkyTick(deps);
    expect(summary.outcome).toBe("backing_off");
    expect(calls()).toBe(0);
    expect(logs).toEqual([
      expect.objectContaining({ level: "info", outcome: "backing_off", status: 0 }),
    ]);
  });

  it("fetches again once the backoff has passed", async () => {
    const { deps, calls } = setup(
      { kind: "http_error", status: 502, detail: "bad gateway" },
      memoryBackoff(NOW - 1),
    );
    const summary = await runOpenSkyTick(deps);
    expect(calls()).toBe(1);
    expect(summary).toMatchObject({ outcome: "http_error", status: 502 });
  });

  it("logs and rethrows unexpected errors", async () => {
    const error = Object.assign(new Error("socket hang up"), { status: undefined });
    const { deps, logs } = setup(error);
    await expect(runOpenSkyTick(deps)).rejects.toThrow("socket hang up");
    expect(logs).toEqual([
      expect.objectContaining({ level: "error", outcome: "error", detail: "socket hang up" }),
    ]);
  });
});
