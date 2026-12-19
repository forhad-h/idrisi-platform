#!/usr/bin/env node
// Bundles a Node entry point and everything it imports (workspace packages
// and npm dependencies) into one ESM file, for the app containers.
//
//   node scripts/bundle.mjs <entry.ts> <outfile.js>
//
// Workspace packages export TypeScript sources, so a container would
// otherwise need a TypeScript loader at runtime; a bundle needs only Node.
import { build } from "esbuild";

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) {
  console.error("usage: node scripts/bundle.mjs <entry.ts> <outfile.js>");
  process.exit(2);
}

const result = await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: "linked",
  legalComments: "none",
  logLevel: "warning",
  metafile: true,
  // CommonJS dependencies call require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  // Optional drivers the code never loads: pg's native binding, and the
  // queue backends BullMQ supports besides ioredis.
  external: ["pg-native", "redis", "bullmq-otel"],
});

const bytes = Object.values(result.metafile.outputs).reduce((sum, o) => sum + o.bytes, 0);
console.log(
  `bundled ${entry} -> ${outfile} (${(bytes / 1024 / 1024).toFixed(1)} MiB with source map)`,
);
