import { defineConfig } from "vitest/config";

// Root Vitest config: `pnpm test` at the repo root runs every workspace
// package as its own project. Packages can add their own vitest.config.ts
// later; until then each one runs with Vitest's defaults.
export default defineConfig({
  test: {
    // apps/ also holds compose files, which are not projects.
    projects: [
      "apps/*",
      "packages/*",
      "!apps/*.yml",
      // Config checks for the compose stacks (Plan 07: the Collector config).
      { test: { name: "infra", include: ["infra/**/*.test.ts"] } },
    ],
    passWithNoTests: true,
  },
});
