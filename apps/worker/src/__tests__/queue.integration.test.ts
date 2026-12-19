/**
 * The BullMQ schedule against a real Redis: the job scheduler fires
 * repeatedly, runs never overlap, and disabling removes the schedule.
 * Runs when TEST_REDIS_URL is set (CI sets it).
 */
import { randomBytes } from "node:crypto";

import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startSchedule } from "../queue.js";

const redisUrl = process.env["TEST_REDIS_URL"]?.trim() || undefined;

describe.skipIf(!redisUrl)("startSchedule (real Redis)", { timeout: 30_000 }, () => {
  let redis: Redis;
  beforeAll(() => {
    redis = new Redis(redisUrl ?? "", { maxRetriesPerRequest: null });
  });
  afterAll(async () => {
    redis?.disconnect();
  });

  it("runs the job every interval, one at a time", async () => {
    const queueName = `test-${randomBytes(4).toString("hex")}`;
    let running = 0;
    let maxRunning = 0;
    let runs = 0;
    const schedule = await startSchedule({
      connection: redis,
      queueName,
      schedulerId: "test-fetch",
      everyMs: 200,
      enabled: true,
      log: () => {},
      run: async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 50));
        running -= 1;
        runs += 1;
        return { ok: true };
      },
    });
    try {
      const deadline = Date.now() + 10_000;
      while (runs < 3 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      expect(runs).toBeGreaterThanOrEqual(3);
      expect(maxRunning).toBe(1);
      expect(await schedule.queue.getJobSchedulersCount()).toBe(1);
    } finally {
      await schedule.queue.obliterate({ force: true });
      await schedule.close();
    }
  });

  it("removes the scheduler when disabled", async () => {
    const queueName = `test-${randomBytes(4).toString("hex")}`;
    const on = await startSchedule({
      connection: redis,
      queueName,
      schedulerId: "test-fetch",
      everyMs: 60_000,
      enabled: true,
      log: () => {},
      run: async () => null,
    });
    await on.close();
    const off = await startSchedule({
      connection: redis,
      queueName,
      schedulerId: "test-fetch",
      everyMs: 60_000,
      enabled: false,
      log: () => {},
      run: async () => null,
    });
    try {
      expect(await off.queue.getJobSchedulersCount()).toBe(0);
    } finally {
      await off.queue.obliterate({ force: true });
      await off.close();
    }
  });
});
