/** Each HTTP request is one SERVER span with its route and status (Plan 06). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SpanKind } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { telemetrySettingsFromEnv } from "bayt-al-hikma/telemetry";
import { startTelemetry, type RunningTelemetry } from "bayt-al-hikma/telemetry-node";

import { buildServer } from "../server.js";

describe("API request spans", () => {
  const spans = new InMemorySpanExporter();
  let telemetry: RunningTelemetry;

  beforeAll(() => {
    telemetry = startTelemetry(telemetrySettingsFromEnv({}, { serviceName: "idrisi-api" }), {
      spanExporter: spans,
    });
  });
  afterAll(async () => {
    await telemetry.shutdown();
  });

  it("records GET /healthz as a server span with its status", async () => {
    const app = await buildServer({
      db: { query: async () => ({ rows: [] }) } as never,
      logLevel: false,
    });
    try {
      const res = await app.inject({ method: "GET", url: "/healthz?x=1" });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const span = spans.getFinishedSpans().find((s) => s.name === "GET /healthz");
    expect(span?.kind).toBe(SpanKind.SERVER);
    expect(span?.attributes).toMatchObject({
      "http.request.method": "GET",
      "http.route": "/healthz",
      "url.path": "/healthz",
      "http.response.status_code": 200,
    });
  });
});
