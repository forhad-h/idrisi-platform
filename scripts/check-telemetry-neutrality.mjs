#!/usr/bin/env node
// The telemetry neutrality invariant (design/build-roadmap.md): no app or
// package code names a telemetry backend. Apps speak OTLP to the
// OpenTelemetry Collector; only the Collector's config (infra/) names where
// the data goes.
//
//   node scripts/check-telemetry-neutrality.mjs              # check apps/ and packages/
//   node scripts/check-telemetry-neutrality.mjs --self-test  # prove it catches a planted name
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const BACKENDS = /openobserve|grafana\s*cloud|datadog|new\s*relic|honeycomb\.io/i;
const SKIP = new Set([
  "node_modules",
  ".next",
  "dist",
  "test-results",
  "playwright-report",
  "public",
]);

export function findBackendNames(dirs) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.size < 2_000_000) {
        const lines = readFileSync(path, "utf8").split("\n");
        lines.forEach((line, i) => {
          if (BACKENDS.test(line)) hits.push(`${path}:${i + 1}: ${line.trim().slice(0, 120)}`);
        });
      }
    }
  };
  for (const dir of dirs) walk(dir);
  return hits;
}

const root = resolve(import.meta.dirname, "..");
if (process.argv.includes("--self-test")) {
  const dir = mkdtempSync(join(tmpdir(), "neutrality-"));
  try {
    mkdirSync(join(dir, "app"));
    writeFileSync(
      join(dir, "app", "clean.ts"),
      "export const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;\n",
    );
    if (findBackendNames([dir]).length !== 0) throw new Error("self-test: clean file flagged");
    writeFileSync(join(dir, "app", "planted.ts"), "const url = 'http://openobserve:5080';\n");
    if (findBackendNames([dir]).length !== 1) throw new Error("self-test: planted name missed");
    console.log("telemetry neutrality self-test: ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} else {
  const hits = findBackendNames([join(root, "apps"), join(root, "packages")]);
  if (hits.length > 0) {
    console.error(
      "Telemetry backends named outside infra/ (apps must only speak OTLP to the Collector):",
    );
    for (const hit of hits) console.error(`  ${hit}`);
    process.exit(1);
  }
  console.log("telemetry neutrality: ok");
}
