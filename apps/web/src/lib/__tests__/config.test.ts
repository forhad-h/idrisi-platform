import { describe, expect, it } from "vitest";

import { DEFAULT_MAP_CONFIG, mapConfigFromEnv } from "../config";

describe("mapConfigFromEnv", () => {
  it("uses the defaults for an empty environment", () => {
    expect(mapConfigFromEnv({})).toEqual(DEFAULT_MAP_CONFIG);
  });

  it("reads every variable", () => {
    expect(
      mapConfigFromEnv({
        NEXT_PUBLIC_API_URL: "https://api.example.test/",
        NEXT_PUBLIC_MAP_STYLE_URL: "https://tiles.example.test/style.json",
        NEXT_PUBLIC_MAP_CENTER: "8.2, 46.8",
        NEXT_PUBLIC_MAP_ZOOM: "6.5",
        MAP_POLL_MS: "2000",
        MAP_MAX_AGE_SECONDS: "300",
        NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.test/",
        NEXT_PUBLIC_OTEL_SERVICE_NAME: "idrisi-web-staging",
      }),
    ).toEqual({
      apiUrl: "https://api.example.test",
      wsUrl: "wss://api.example.test",
      styleUrl: "https://tiles.example.test/style.json",
      center: [8.2, 46.8],
      zoom: 6.5,
      pollMs: 2000,
      maxAgeMs: 300_000,
      otlpEndpoint: "https://otel.example.test",
      otelServiceName: "idrisi-web-staging",
      roleSwitcher: false,
      oidc: null,
    });
  });

  it("signs in with an OIDC provider, and then never offers the dev role picker", () => {
    const config = mapConfigFromEnv({
      NEXT_PUBLIC_OIDC_ISSUER: "http://localhost:8080/realms/idrisi/",
      NEXT_PUBLIC_ENABLE_ROLE_SWITCHER: "true",
    });
    expect(config.oidc).toEqual({
      issuer: "http://localhost:8080/realms/idrisi",
      clientId: "idrisi-web",
    });
    expect(config.roleSwitcher).toBe(false);
    expect(
      mapConfigFromEnv({
        NEXT_PUBLIC_OIDC_ISSUER: "https://id.example",
        NEXT_PUBLIC_OIDC_CLIENT_ID: "maps",
      }).oidc,
    ).toEqual({ issuer: "https://id.example", clientId: "maps" });
    expect(mapConfigFromEnv({ NEXT_PUBLIC_OIDC_ISSUER: "keycloak" }).oidc).toBeNull();
  });

  it("sends no browser telemetry unless an http(s) endpoint is set", () => {
    expect(mapConfigFromEnv({}).otlpEndpoint).toBeNull();
    expect(
      mapConfigFromEnv({ NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT: "off" }).otlpEndpoint,
    ).toBeNull();
  });

  it("takes an explicit live feed URL, or off", () => {
    expect(mapConfigFromEnv({ NEXT_PUBLIC_WS_URL: "wss://live.example.test/" }).wsUrl).toBe(
      "wss://live.example.test",
    );
    expect(mapConfigFromEnv({ NEXT_PUBLIC_WS_URL: "off" }).wsUrl).toBeNull();
  });

  it("ignores values it can't use", () => {
    const c = mapConfigFromEnv({
      NEXT_PUBLIC_MAP_CENTER: "200,10",
      NEXT_PUBLIC_MAP_ZOOM: "-1",
      MAP_POLL_MS: "x",
    });
    expect(c.center).toEqual(DEFAULT_MAP_CONFIG.center);
    expect(c.zoom).toBe(DEFAULT_MAP_CONFIG.zoom);
    expect(c.pollMs).toBe(DEFAULT_MAP_CONFIG.pollMs);
  });
});
