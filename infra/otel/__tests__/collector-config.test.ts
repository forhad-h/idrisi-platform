// The Collector config's shape (Plan 07): which receivers, processors,
// exporters and pipelines exist. Removing a pipeline or the browser's CORS
// rule by accident fails here, before it fails silently at runtime.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";
import { describe, expect, it } from "vitest";

interface Pipeline {
  receivers: string[];
  processors: string[];
  exporters: string[];
}
interface CollectorConfig {
  extensions: Record<string, unknown>;
  receivers: {
    otlp: { protocols: { http: { endpoint: string; cors: { allowed_origins: string[] } } } };
  };
  processors: Record<string, unknown>;
  exporters: Record<string, { endpoint: string }>;
  service: { extensions: string[]; pipelines: Record<string, Pipeline> };
}

const load = (path: string) => parse(readFileSync(path, "utf8")) as CollectorConfig;
const root = join(import.meta.dirname, "..", "..", "..");

// Dev: the shared Collector config al-Idrisi runs (bayt-al-hikma 0.12,
// infra/observability/collector.yaml), checked here so an update that drops a
// pipeline al-Idrisi relies on fails this repo's CI.
describe("shared collector.yaml (dev)", () => {
  const config = load(
    join(root, "node_modules", "bayt-al-hikma", "infra", "observability", "collector.yaml"),
  );

  it("keeps its components", () => {
    expect({
      extensions: Object.keys(config.extensions).sort(),
      receivers: Object.keys(config.receivers).sort(),
      processors: Object.keys(config.processors).sort(),
      exporters: Object.keys(config.exporters).sort(),
      serviceExtensions: [...config.service.extensions].sort(),
    }).toMatchInlineSnapshot(`
      {
        "exporters": [
          "otlphttp/openobserve",
        ],
        "extensions": [
          "basicauth/openobserve",
          "health_check",
        ],
        "processors": [
          "batch",
          "memory_limiter",
          "transform/container-logs",
        ],
        "receivers": [
          "fluentforward",
          "otlp",
        ],
        "serviceExtensions": [
          "basicauth/openobserve",
          "health_check",
        ],
      }
    `);
  });

  it("runs traces, metrics and logs from OTLP to the backend, memory limiter first", () => {
    const { pipelines } = config.service;
    expect(Object.keys(pipelines).sort()).toEqual(["logs", "metrics", "traces"]);
    for (const name of ["traces", "metrics"]) {
      expect(pipelines[name]).toEqual({
        receivers: ["otlp"],
        processors: ["memory_limiter", "batch"],
        exporters: ["otlphttp/openobserve"],
      });
    }
  });

  it("also takes Postgres and Redis container logs into the logs pipeline", () => {
    expect(config.service.pipelines["logs"]).toEqual({
      receivers: ["otlp", "fluentforward"],
      processors: ["memory_limiter", "transform/container-logs", "batch"],
      exporters: ["otlphttp/openobserve"],
    });
  });

  it("lets the map's origin post browser spans", () => {
    expect(config.receivers.otlp.protocols.http.endpoint).toBe("0.0.0.0:4318");
    expect(config.receivers.otlp.protocols.http.cors.allowed_origins).toEqual([
      "${env:WEB_ORIGIN}",
    ]);
  });
});

describe("collector.prod.yaml", () => {
  const config = load(join(root, "infra", "otel", "collector.prod.yaml"));

  it("has the same pipelines as dev, so Plan 17 only swaps the exporter", () => {
    expect(Object.keys(config.service.pipelines).sort()).toEqual(["logs", "metrics", "traces"]);
    for (const pipeline of Object.values(config.service.pipelines)) {
      expect(pipeline.receivers).toEqual(["otlp"]);
      expect(pipeline.processors[0]).toBe("memory_limiter");
    }
  });
});
