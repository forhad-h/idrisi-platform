import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The map image (apps/web/Dockerfile) builds a self-contained server with
  // NEXT_OUTPUT=standalone; traced from the repository root (pnpm workspace).
  // Other builds (`pnpm build`, the e2e tests) keep the usual `next start` output.
  ...(process.env["NEXT_OUTPUT"] === "standalone"
    ? {
        output: "standalone" as const,
        outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
      }
    : {}),
  // Type-only imports from the API (AppRouter) and shared wire types; no
  // runtime code from workspace packages reaches the browser bundle.
  typescript: { tsconfigPath: "tsconfig.json" },
};

export default nextConfig;
