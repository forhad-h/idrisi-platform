import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against the production build (`pnpm build` first). The
// API is mocked inside each test, so no database, worker or OpenSky is needed.
const PORT = Number(process.env["E2E_PORT"] ?? 3100);

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 60_000,
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        // SwiftShader gives headless Chromium WebGL2 without a GPU; deck.gl and MapLibre need it.
        launchOptions: {
          args: [
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
          ],
        },
      },
    },
  ],
  webServer: {
    command: `pnpm exec next start --port ${PORT}`,
    url: `http://localhost:${PORT}/api/healthz`,
    reuseExistingServer: !process.env["CI"],
    timeout: 60_000,
    env: {
      // Never reached: every API call is answered by the test's route handler.
      NEXT_PUBLIC_API_URL: "http://api.idrisi.test",
      NEXT_PUBLIC_MAP_CENTER: "-73.95,40.7",
      NEXT_PUBLIC_MAP_ZOOM: "9",
      NEXT_PUBLIC_ENABLE_ROLE_SWITCHER: "true",
      // e2e/bench.e2e.ts drives /bench (Plan 14's rendering benchmark).
      ENABLE_BENCH_PAGE: "true",
    },
  },
});
