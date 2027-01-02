import { defineConfig, devices } from "@playwright/test";

// The map in a real browser against the real stack (`make up` first): the
// API, the worker, Postgres, Redis, Cerbos and Keycloak all running, with live OpenSky
// and USGS data. Unlike playwright.config.ts nothing is mocked. The map is the
// stack's own idrisi-web container on :3000, the origin the API's CORS, the
// live feed and Keycloak's redirects allow.
const PORT = Number(process.env["LIVE_E2E_PORT"] ?? 3000);
const API_URL = process.env["LIVE_API_URL"] ?? "http://localhost:4000";
// Plan 16: `make up` runs a development Keycloak; the map signs in with it.
const OIDC_ISSUER = process.env["LIVE_OIDC_ISSUER"] ?? "http://localhost:8080/realms/idrisi";

export default defineConfig({
  testDir: "e2e-live",
  testMatch: "**/*.live.ts",
  timeout: 120_000,
  retries: 0,
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-live-report" }]]
    : "list",
  outputDir: "test-results-live",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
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
  // `make up` serves the map itself (the idrisi-web image, the default): test
  // that. With LIVE_E2E_SERVE=true, start this checkout's production build
  // instead (`pnpm -F @idrisi/web build` first), on LIVE_E2E_PORT.
  ...(process.env["LIVE_E2E_SERVE"] === "true"
    ? {
        webServer: {
          command: `pnpm exec next start --port ${PORT}`,
          url: `http://localhost:${PORT}/api/healthz`,
          reuseExistingServer: !process.env["CI"],
          timeout: 60_000,
          env: {
            NEXT_PUBLIC_API_URL: API_URL,
            NEXT_PUBLIC_OIDC_ISSUER: OIDC_ISSUER,
            NEXT_PUBLIC_MAP_CENTER: "-73.95,40.7",
            NEXT_PUBLIC_MAP_ZOOM: "5",
          },
        },
      }
    : {}),
});
