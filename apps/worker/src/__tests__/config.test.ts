import { describe, expect, it } from "vitest";

import {
  ConfigError,
  DEFAULT_OPENSKY_API_URL,
  DEFAULT_OPENSKY_TOKEN_URL,
  configFromEnv,
} from "../config.js";

describe("configFromEnv", () => {
  it("has working defaults: anonymous OpenSky over NYC every 30 s", () => {
    const config = configFromEnv({});
    expect(config).toEqual({
      logLevel: "info",
      databaseUrl: "postgres://idrisi:idrisi@localhost:5432/idrisi",
      databasePoolMax: 5,
      redisUrl: "redis://localhost:6379",
      h3Resolution: 7,
      opensky: {
        enabled: true,
        bbox: { lamin: 40.4, lomin: -74.3, lamax: 41, lomax: -73.6 },
        intervalMs: 30_000,
        apiUrl: DEFAULT_OPENSKY_API_URL,
        tokenUrl: DEFAULT_OPENSKY_TOKEN_URL,
        timeoutMs: 15_000,
      },
      tracksStream: { name: "idrisi.tracks", maxLen: 100_000 },
      usgs: {
        enabled: true,
        feedUrl: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson",
        intervalMs: 300_000,
      },
      alerts: {
        enabled: true,
        intervalMs: 5000,
        channels: ["log"],
        webhookUrl: null,
        stream: "idrisi.alerts",
      },
    });
    expect(config.opensky.credentials).toBeUndefined();
  });

  it("reads the alert settings and needs a URL for webhooks", () => {
    expect(
      configFromEnv({
        NOTIFY_CHANNELS: "log, webhook",
        NOTIFY_WEBHOOK_URL: "https://hooks.example.test/idrisi",
        ALERT_EVAL_INTERVAL_MS: "10000",
      }).alerts,
    ).toMatchObject({
      channels: ["log", "webhook"],
      webhookUrl: "https://hooks.example.test/idrisi",
      intervalMs: 10000,
    });
    expect(() => configFromEnv({ NOTIFY_CHANNELS: "webhook" })).toThrow(/NOTIFY_WEBHOOK_URL/);
    expect(() => configFromEnv({ NOTIFY_CHANNELS: "pager" })).toThrow(/NOTIFY_CHANNELS/);
  });

  it("reads the realtime stream settings", () => {
    expect(
      configFromEnv({ REDIS_TRACKS_STREAM: "x.tracks", REDIS_TRACKS_MAXLEN: "5000" }).tracksStream,
    ).toEqual({ name: "x.tracks", maxLen: 5000 });
    expect(() => configFromEnv({ REDIS_TRACKS_MAXLEN: "10" })).toThrow(/REDIS_TRACKS_MAXLEN/);
  });

  it("reads every OpenSky setting, treating blank values as unset", () => {
    const config = configFromEnv({
      OPENSKY_BBOX: "51.2,-0.6,51.8,0.4",
      OPENSKY_INTERVAL_MS: "60000",
      OPENSKY_CLIENT_ID: " me-api-client ",
      OPENSKY_CLIENT_SECRET: "secret",
      OPENSKY_ENABLED: "false",
      OPENSKY_API_URL: "http://localhost:9999/api/",
      OPENSKY_TIMEOUT_MS: "",
      LOG_LEVEL: "debug",
    });
    expect(config.logLevel).toBe("debug");
    expect(config.opensky).toMatchObject({
      enabled: false,
      bbox: { lamin: 51.2, lomin: -0.6, lamax: 51.8, lomax: 0.4 },
      intervalMs: 60_000,
      credentials: { clientId: "me-api-client", clientSecret: "secret" },
      apiUrl: "http://localhost:9999/api",
      timeoutMs: 15_000,
    });
  });

  it.each([
    [{ OPENSKY_CLIENT_ID: "only-id" }, /both OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET/],
    [{ OPENSKY_CLIENT_SECRET: "only-secret" }, /both/],
    [{ OPENSKY_BBOX: "1,2,3" }, /OPENSKY_BBOX/],
    [{ OPENSKY_INTERVAL_MS: "1000" }, /OPENSKY_INTERVAL_MS must be an integer from 5000/],
    [{ OPENSKY_INTERVAL_MS: "30s" }, /OPENSKY_INTERVAL_MS/],
    [{ OPENSKY_ENABLED: "maybe" }, /OPENSKY_ENABLED/],
    [{ OPENSKY_API_URL: "ftp://x" }, /http\(s\)/],
    [{ H3_RESOLUTION: "16" }, /H3_RESOLUTION/],
    [{ LOG_LEVEL: "verbose" }, /LOG_LEVEL/],
    [{ DATABASE_URL: "mysql://x" }, /DATABASE_URL/],
    [{ REDIS_URL: "http://x" }, /REDIS_URL/],
  ])("rejects %j", (env, message) => {
    expect(() => configFromEnv(env)).toThrow(ConfigError);
    expect(() => configFromEnv(env)).toThrow(message);
  });
});
