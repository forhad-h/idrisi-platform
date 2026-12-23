import { describe, expect, it, vi } from "vitest";

import type { AlertSummary } from "@idrisi/shared";

import { createNotifier, parseChannels } from "../notify.js";

const alert: AlertSummary = {
  id: "a1",
  rule_id: "r1",
  entity_id: "e1",
  geofence_id: "g1",
  severity: "warning",
  message: "DAL1234 entered JFK",
  context: null,
  triggered_at: "2026-12-23T00:00:00.000Z",
  acknowledged_at: null,
};

describe("createNotifier", () => {
  it("logs and posts to the webhook on the channels both the rule and config allow", async () => {
    const logs: Record<string, unknown>[] = [];
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const notify = createNotifier({
      enabled: ["log", "webhook"],
      webhookUrl: "https://hooks.example.test/x",
      log: (r) => logs.push(r),
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    await notify(alert, ["log", "webhook"]);
    expect(logs).toEqual([expect.objectContaining({ msg: "alert", message: alert.message })]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://hooks.example.test/x");
    expect(JSON.parse(String(init.body))).toEqual({ type: "alert", alert });
  });

  it("skips channels the config does not enable", async () => {
    const fetch = vi.fn();
    const notify = createNotifier({
      enabled: ["log"],
      webhookUrl: "https://hooks.example.test/x",
      log: () => {},
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    await notify(alert, ["webhook"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("logs a failed webhook instead of throwing", async () => {
    const logs: Record<string, unknown>[] = [];
    const notify = createNotifier({
      enabled: ["webhook"],
      webhookUrl: "https://hooks.example.test/x",
      log: (r) => logs.push(r),
      fetch: (async () => new Response(null, { status: 500 })) as typeof globalThis.fetch,
    });
    await expect(notify(alert, ["webhook"])).resolves.toBeUndefined();
    expect(logs[0]).toMatchObject({
      level: "warn",
      msg: "alert webhook failed",
      detail: "HTTP 500",
    });
  });
});

describe("parseChannels", () => {
  it("defaults to log and rejects unknown names", () => {
    expect(parseChannels(undefined)).toEqual(["log"]);
    expect(parseChannels(" log , webhook,log")).toEqual(["log", "webhook"]);
    expect(() => parseChannels("email")).toThrow(/email/);
  });
});
