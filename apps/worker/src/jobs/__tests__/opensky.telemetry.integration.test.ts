/**
 * Plan 06's check: with an in-memory exporter, one OpenSky tick produces the
 * `opensky.fetch` → `opensky.upsert` span tree and counts the stored points.
 * Runs when TEST_DATABASE_URL is set (the tick writes to a throwaway schema).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { telemetrySettingsFromEnv } from "bayt-al-hikma/telemetry";
import { startTelemetry, type RunningTelemetry } from "bayt-al-hikma/telemetry-node";

import { STATES_T0 } from "../../opensky/__fixtures__/states-nyc.js";
import { runOpenSkyTick } from "../opensky.js";

const url = testDatabaseUrl();

describe.skipIf(!url)("OpenSky tick telemetry", { timeout: 60_000 }, () => {
  let db: TestSchema;
  let telemetry: RunningTelemetry;
  const spans = new InMemorySpanExporter();
  const metrics = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);

  beforeAll(async () => {
    db = await createTestSchema(url ?? "", "test_worker_otel");
    telemetry = startTelemetry(
      telemetrySettingsFromEnv(
        { OTEL_RESOURCE_ATTRIBUTES: "service.namespace=idrisi,deployment.environment=test" },
        { serviceName: "idrisi-worker" },
      ),
      {
        spanExporter: spans,
        metricReader: new PeriodicExportingMetricReader({
          exporter: metrics,
          exportIntervalMillis: 60_000,
        }),
      },
    );
  });
  afterAll(async () => {
    await telemetry?.shutdown();
    await db?.drop();
  });

  it("produces opensky.fetch → opensky.upsert and counts the stored points", async () => {
    await runOpenSkyTick({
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
      bbox: { lamin: 40.4, lomin: -74.3, lamax: 41, lomax: -73.6 },
      resolution: 7,
      log: () => {},
      backoff: { get: async () => null, set: async () => {} },
    });
    await telemetry.forceFlush();

    const finished = spans.getFinishedSpans();
    const fetch = finished.find((s) => s.name === "opensky.fetch");
    const upsert = finished.find((s) => s.name === "opensky.upsert");
    expect(upsert?.parentSpanContext?.spanId).toBe(fetch?.spanContext().spanId);
    expect(fetch?.attributes).toMatchObject({
      "opensky.outcome": "stored",
      "opensky.tracks_inserted": 4,
    });
    expect(fetch?.resource.attributes).toMatchObject({
      "service.name": "idrisi-worker",
      "service.namespace": "idrisi",
      "deployment.environment": "test",
    });

    const metric = metrics
      .getMetrics()
      .at(-1)
      ?.scopeMetrics.flatMap((s) => s.metrics)
      .find((m) => m.descriptor.name === "opensky.records_ingested_total");
    expect(metric?.dataPoints[0]?.value).toBe(4);
  });
});
