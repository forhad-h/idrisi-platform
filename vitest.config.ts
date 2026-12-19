import { defineConfig } from "vitest/config";

// Root Vitest config: `pnpm test` at the repo root runs every workspace
// package as its own project. Packages can add their own vitest.config.ts
// later; until then each one runs with Vitest's defaults.
export default defineConfig({
  test: {
    // apps/ also holds docker-compose.yml, which is not a project.
    projects: ["apps/*", "packages/*", "!apps/docker-compose.yml"],
    passWithNoTests: true,
  },
});
