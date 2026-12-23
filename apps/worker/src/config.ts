/**
 * The worker's settings, read once from the environment at startup. Every
 * variable is listed in `.env.example`; a bad value stops the process with a
 * message that names it, instead of a fetcher misbehaving later.
 */
import { DEV_DATABASE_URL, isLogLevel, type LogLevel } from "@idrisi/db";
import type { NotifyChannel } from "@idrisi/shared";
import { parseBBox, toOpenSkyBox, type OpenSkyBox } from "bayt-al-hikma/geo";
import { DEFAULT_RESOLUTION, MAX_RESOLUTION } from "bayt-al-hikma/h3";
import { OPENSKY_API_URL, OPENSKY_TOKEN_URL, type OpenSkyCredentials } from "bayt-al-hikma/opensky";
import { USGS_FEEDS } from "bayt-al-hikma/usgs";

import { parseChannels } from "./alerts/notify.js";

/** Thrown when a setting in the environment is missing or invalid. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** OAuth2 client credentials for OpenSky (both or neither). */
export type { OpenSkyCredentials };

export interface OpenSkyConfig {
  /** `OPENSKY_ENABLED` (default true). `false` keeps the scheduler off. */
  readonly enabled: boolean;
  readonly bbox: OpenSkyBox;
  readonly intervalMs: number;
  /** Absent: anonymous access. */
  readonly credentials?: OpenSkyCredentials;
  /** `OPENSKY_API_URL`, the REST base. Overridable for tests and proxies. */
  readonly apiUrl: string;
  /** `OPENSKY_TOKEN_URL`, the OAuth2 token endpoint. */
  readonly tokenUrl: string;
  /** `OPENSKY_TIMEOUT_MS`: one HTTP request's limit. */
  readonly timeoutMs: number;
}

export interface WorkerConfig {
  readonly logLevel: LogLevel;
  readonly databaseUrl: string;
  readonly databasePoolMax: number;
  readonly redisUrl: string;
  readonly h3Resolution: number;
  readonly opensky: OpenSkyConfig;
  /** Plan 08: the Redis Stream every new track point is published to. */
  readonly tracksStream: { readonly name: string; readonly maxLen: number };
  /** Plan 10: the USGS earthquake poller. */
  readonly usgs: {
    readonly enabled: boolean;
    readonly feedUrl: string;
    readonly intervalMs: number;
  };
  /** Plan 12: the alert evaluator and where alerts go. */
  readonly alerts: {
    readonly enabled: boolean;
    readonly intervalMs: number;
    readonly channels: readonly NotifyChannel[];
    readonly webhookUrl: string | null;
    readonly stream: string;
  };
}

/** New York City, matching `.env.example` and README §9 Phase 1. */
export const DEFAULT_OPENSKY_BBOX = "40.4,-74.3,41.0,-73.6";
export const DEFAULT_OPENSKY_INTERVAL_MS = 30_000;
/** Plan 08's stream, shared with the API (`REDIS_TRACKS_STREAM`). */
export const DEFAULT_TRACKS_STREAM = "idrisi.tracks";
export const DEFAULT_TRACKS_MAXLEN = 100_000;
export const DEFAULT_ALERT_EVAL_INTERVAL_MS = 5_000;
export const DEFAULT_USGS_FEED_URL = USGS_FEEDS.m25Week;
export const DEFAULT_USGS_INTERVAL_MS = 5 * 60_000;
export const DEFAULT_ALERTS_STREAM = "idrisi.alerts";
export const DEFAULT_OPENSKY_API_URL = OPENSKY_API_URL;
export const DEFAULT_OPENSKY_TOKEN_URL = OPENSKY_TOKEN_URL;
/** OpenSky's anonymous data refreshes every 10 s; polling faster only spends quota. */
export const MIN_OPENSKY_INTERVAL_MS = 5_000;

type Env = Readonly<Record<string, string | undefined>>;

function read(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = read(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(
      `${name} must be an integer from ${min} to ${max}, got ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

function boolean(env: Env, name: string, fallback: boolean): boolean {
  const raw = read(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  throw new ConfigError(`${name} must be true or false, got ${JSON.stringify(raw)}`);
}

function httpUrl(env: Env, name: string, fallback: string): string {
  const raw = read(env, name) ?? fallback;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`${name} is not a valid URL: ${JSON.stringify(raw)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`${name} must be an http(s) URL, got ${JSON.stringify(raw)}`);
  }
  return raw.replace(/\/+$/, "");
}

function credentials(env: Env): OpenSkyCredentials | undefined {
  const clientId = read(env, "OPENSKY_CLIENT_ID");
  const clientSecret = read(env, "OPENSKY_CLIENT_SECRET");
  if (clientId === undefined && clientSecret === undefined) return undefined;
  if (clientId === undefined || clientSecret === undefined) {
    throw new ConfigError(
      "Set both OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET for OAuth2, or neither for anonymous access",
    );
  }
  return { clientId, clientSecret };
}

export function configFromEnv(env: Env = process.env): WorkerConfig {
  const logLevel = read(env, "LOG_LEVEL") ?? "info";
  if (!isLogLevel(logLevel)) {
    throw new ConfigError(
      `LOG_LEVEL must be debug, info, warn or error, got ${JSON.stringify(logLevel)}`,
    );
  }

  const databaseUrl = read(env, "DATABASE_URL") ?? DEV_DATABASE_URL;
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new ConfigError("DATABASE_URL must start with postgres:// or postgresql://");
  }
  const redisUrl = read(env, "REDIS_URL") ?? "redis://localhost:6379";
  if (!/^rediss?:\/\//.test(redisUrl)) {
    throw new ConfigError("REDIS_URL must start with redis:// or rediss://");
  }

  let bbox: OpenSkyBox;
  try {
    // `lamin,lomin,lamax,lomax`. OpenSky cannot query across the antimeridian.
    bbox = toOpenSkyBox(
      parseBBox(read(env, "OPENSKY_BBOX") ?? DEFAULT_OPENSKY_BBOX, {
        order: "latlon",
        allowAntimeridian: false,
      }),
    );
  } catch (error) {
    throw new ConfigError(`OPENSKY_BBOX: ${(error as Error).message}`);
  }

  const creds = credentials(env);
  let channels: NotifyChannel[];
  try {
    channels = parseChannels(read(env, "NOTIFY_CHANNELS"));
  } catch (error) {
    throw new ConfigError(`NOTIFY_CHANNELS: ${(error as Error).message}`);
  }
  const webhookRaw = read(env, "NOTIFY_WEBHOOK_URL");
  const webhookUrl =
    webhookRaw === undefined ? null : httpUrl(env, "NOTIFY_WEBHOOK_URL", webhookRaw);
  if (channels.includes("webhook") && webhookUrl === null) {
    throw new ConfigError("NOTIFY_CHANNELS includes webhook: set NOTIFY_WEBHOOK_URL");
  }
  return {
    logLevel,
    databaseUrl,
    databasePoolMax: integer(env, "DATABASE_POOL_MAX", 5, 1, 100),
    redisUrl,
    h3Resolution: integer(env, "H3_RESOLUTION", DEFAULT_RESOLUTION, 0, MAX_RESOLUTION),
    tracksStream: {
      name: read(env, "REDIS_TRACKS_STREAM") ?? DEFAULT_TRACKS_STREAM,
      maxLen: integer(env, "REDIS_TRACKS_MAXLEN", DEFAULT_TRACKS_MAXLEN, 1000, 10_000_000),
    },
    usgs: {
      enabled: boolean(env, "USGS_ENABLED", true),
      feedUrl: httpUrl(env, "USGS_FEED_URL", DEFAULT_USGS_FEED_URL),
      // USGS refreshes the summary feeds every minute; slower than that only spares them.
      intervalMs: integer(
        env,
        "USGS_INTERVAL_MS",
        DEFAULT_USGS_INTERVAL_MS,
        60_000,
        24 * 60 * 60 * 1000,
      ),
    },
    alerts: {
      enabled: boolean(env, "ALERTS_ENABLED", true),
      intervalMs: integer(
        env,
        "ALERT_EVAL_INTERVAL_MS",
        DEFAULT_ALERT_EVAL_INTERVAL_MS,
        1000,
        3_600_000,
      ),
      channels,
      webhookUrl,
      stream: read(env, "REDIS_ALERTS_STREAM") ?? DEFAULT_ALERTS_STREAM,
    },
    opensky: {
      enabled: boolean(env, "OPENSKY_ENABLED", true),
      bbox,
      intervalMs: integer(
        env,
        "OPENSKY_INTERVAL_MS",
        DEFAULT_OPENSKY_INTERVAL_MS,
        MIN_OPENSKY_INTERVAL_MS,
        24 * 60 * 60 * 1000,
      ),
      ...(creds ? { credentials: creds } : {}),
      apiUrl: httpUrl(env, "OPENSKY_API_URL", DEFAULT_OPENSKY_API_URL),
      tokenUrl: httpUrl(env, "OPENSKY_TOKEN_URL", DEFAULT_OPENSKY_TOKEN_URL),
      timeoutMs: integer(env, "OPENSKY_TIMEOUT_MS", 15_000, 1_000, 120_000),
    },
  };
}
