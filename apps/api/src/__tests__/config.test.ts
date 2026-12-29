import { describe, expect, it } from "vitest";

import { ApiConfigError, apiConfigFromEnv } from "../config.js";

const DATABASE_URL = "postgres://idrisi:idrisi@localhost:5432/idrisi";

describe("apiConfigFromEnv", () => {
  it("defaults to port 4000 on all interfaces", () => {
    expect(apiConfigFromEnv({ DATABASE_URL })).toEqual({
      host: "0.0.0.0",
      port: 4000,
      logLevel: "info",
      corsOrigins: [],
      viewers: { defaultRole: "analyst", devRoleSwitcher: false },
      oidc: null,
      cerbosUrl: null,
      db: { connectionString: DATABASE_URL, max: 10 },
      realtime: { redisUrl: null, stream: "idrisi.tracks", alertsStream: "idrisi.alerts" },
    });
  });

  it("reads the Cerbos address and refuses a bad one", () => {
    expect(apiConfigFromEnv({ DATABASE_URL, CERBOS_URL: "http://cerbos:3592" }).cerbosUrl).toBe(
      "http://cerbos:3592",
    );
    const pair = "a=http://cerbos-a:3592, b=https://cerbos-b:3592";
    expect(apiConfigFromEnv({ DATABASE_URL, CERBOS_URL: pair }).cerbosUrl).toBe(pair);
    expect(() =>
      apiConfigFromEnv({ DATABASE_URL, CERBOS_URL: "http://cerbos-a:3592,cerbos-b:3592" }),
    ).toThrow(/CERBOS_URL/);
    expect(() => apiConfigFromEnv({ DATABASE_URL, CERBOS_URL: "cerbos:3592" })).toThrow(
      /CERBOS_URL/,
    );
  });

  it("reads the default role and the dev role switcher (Plan 16)", () => {
    expect(
      apiConfigFromEnv({
        DATABASE_URL,
        API_DEFAULT_ROLE: "Operator",
        API_DEV_ROLE_SWITCHER: "true",
      }).viewers,
    ).toEqual({ defaultRole: "operator", devRoleSwitcher: true });
    expect(() => apiConfigFromEnv({ DATABASE_URL, API_DEFAULT_ROLE: "root" })).toThrow(
      /API_DEFAULT_ROLE/,
    );
  });

  it("turns sign-in on with OIDC_ISSUER (Plan 16)", () => {
    expect(apiConfigFromEnv({ DATABASE_URL, OIDC_ISSUER: "http://kc/realms/idrisi" }).oidc).toEqual(
      {
        issuer: "http://kc/realms/idrisi",
        audience: "idrisi-api",
        jwksUrl: null,
      },
    );
    expect(
      apiConfigFromEnv({ DATABASE_URL, OIDC_ISSUER: "https://id.example", OIDC_AUDIENCE: "maps" })
        .oidc,
    ).toEqual({ issuer: "https://id.example", audience: "maps", jwksUrl: null });
    expect(
      apiConfigFromEnv({
        DATABASE_URL,
        OIDC_ISSUER: "http://localhost:8080/realms/idrisi",
        OIDC_JWKS_URL: "http://keycloak:8080/realms/idrisi/protocol/openid-connect/certs",
      }).oidc?.jwksUrl,
    ).toBe("http://keycloak:8080/realms/idrisi/protocol/openid-connect/certs");
  });

  it("reads the live feed's Redis and stream", () => {
    expect(
      apiConfigFromEnv({ DATABASE_URL, REDIS_URL: "redis://r:6379", REDIS_TRACKS_STREAM: "t" })
        .realtime,
    ).toEqual({ redisUrl: "redis://r:6379", stream: "t", alertsStream: "idrisi.alerts" });
  });

  it("reads host, port, log level and CORS origins", () => {
    const config = apiConfigFromEnv({
      DATABASE_URL,
      API_HOST: "127.0.0.1",
      API_PORT: "4100",
      LOG_LEVEL: "debug",
      CORS_ORIGIN: "http://localhost:3000, https://idrisi.example ,",
    });
    expect(config).toMatchObject({
      host: "127.0.0.1",
      port: 4100,
      logLevel: "debug",
      corsOrigins: ["http://localhost:3000", "https://idrisi.example"],
    });
  });

  it.each([
    [{ DATABASE_URL, API_PORT: "0" }, /API_PORT/],
    [{ DATABASE_URL, API_PORT: "http" }, /API_PORT/],
    [{ DATABASE_URL, LOG_LEVEL: "trace" }, /LOG_LEVEL/],
    [{ DATABASE_URL, REDIS_URL: "localhost:6379" }, /REDIS_URL/],
    [{ DATABASE_URL, OIDC_ISSUER: "keycloak/realms/idrisi" }, /OIDC_ISSUER/],
    [
      { DATABASE_URL, OIDC_ISSUER: "http://kc/realms/idrisi", API_DEV_ROLE_SWITCHER: "true" },
      /API_DEV_ROLE_SWITCHER/,
    ],
  ])("rejects %j", (env, message) => {
    expect(() => apiConfigFromEnv(env)).toThrow(ApiConfigError);
    expect(() => apiConfigFromEnv(env)).toThrow(message);
  });

  it("requires DATABASE_URL", () => {
    expect(() => apiConfigFromEnv({})).toThrow(/DATABASE_URL is not set/);
  });
});
