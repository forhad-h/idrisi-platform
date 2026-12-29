/**
 * The API's settings, read once from the environment at startup (every
 * variable is in `.env.example`).
 */
import { ROLES, isRole, type ViewerSettings } from "./security/roles.js";
import { dbConfigFromEnv, type DbConfig } from "./db/client.js";

export class ApiConfigError extends Error {
  override readonly name = "ApiConfigError";
}

export type ApiLogLevel = "debug" | "info" | "warn" | "error";

export interface ApiConfig {
  readonly host: string;
  readonly port: number;
  readonly logLevel: ApiLogLevel;
  /** Origins allowed by CORS (`CORS_ORIGIN`, comma-separated). Empty: CORS off. */
  readonly corsOrigins: readonly string[];
  /** Plan 16: `API_DEFAULT_ROLE` (analyst) and `API_DEV_ROLE_SWITCHER` (false). */
  readonly viewers: ViewerSettings;
  /**
   * Plan 16: sign-in. `OIDC_ISSUER` (the provider's issuer URL) turns it on;
   * tokens must name `OIDC_AUDIENCE` (default idrisi-api). Null: no sign-in.
   */
  readonly oidc: {
    readonly issuer: string;
    readonly audience: string;
    /** `OIDC_JWKS_URL`: where to fetch signing keys when the issuer URL isn't reachable from here. */
    readonly jwksUrl: string | null;
  } | null;
  /**
   * Plan 16: the Cerbos PDP (`CERBOS_URL`), or several in priority order,
   * comma separated (failover). Null: the built-in role table (dev only).
   */
  readonly cerbosUrl: string | null;
  readonly db: DbConfig;
  /** Plan 08: the live feed tails this Redis Stream. Null `redisUrl`: no live feed. */
  readonly realtime: {
    readonly redisUrl: string | null;
    readonly stream: string;
    /** Plan 12: the worker's alerts stream. */
    readonly alertsStream: string;
  };
}

type Env = Readonly<Record<string, string | undefined>>;

export function apiConfigFromEnv(env: Env = process.env): ApiConfig {
  const host = env["API_HOST"]?.trim() || "0.0.0.0";
  const rawPort = env["API_PORT"]?.trim() || "4000";
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new ApiConfigError(`API_PORT must be a port number, got ${JSON.stringify(rawPort)}`);
  }
  const logLevel = env["LOG_LEVEL"]?.trim() || "info";
  if (!["debug", "info", "warn", "error"].includes(logLevel)) {
    throw new ApiConfigError(
      `LOG_LEVEL must be debug, info, warn or error, got ${JSON.stringify(logLevel)}`,
    );
  }
  const corsOrigins = (env["CORS_ORIGIN"] ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin !== "");
  const defaultRole = env["API_DEFAULT_ROLE"]?.trim().toLowerCase() || "analyst";
  if (!isRole(defaultRole)) {
    throw new ApiConfigError(
      `API_DEFAULT_ROLE must be one of ${ROLES.join(", ")}, got ${JSON.stringify(defaultRole)}`,
    );
  }
  const devRoleSwitcher = env["API_DEV_ROLE_SWITCHER"]?.trim().toLowerCase() === "true";
  const issuer = env["OIDC_ISSUER"]?.trim() || null;
  if (issuer !== null && !/^https?:\/\//.test(issuer)) {
    throw new ApiConfigError("OIDC_ISSUER must start with http:// or https://");
  }
  if (issuer !== null && devRoleSwitcher) {
    throw new ApiConfigError("API_DEV_ROLE_SWITCHER can't be on with OIDC_ISSUER (sign-in)");
  }
  const jwksUrl = env["OIDC_JWKS_URL"]?.trim() || null;
  if (jwksUrl !== null && !/^https?:\/\//.test(jwksUrl)) {
    throw new ApiConfigError("OIDC_JWKS_URL must start with http:// or https://");
  }
  const oidc = issuer
    ? { issuer, audience: env["OIDC_AUDIENCE"]?.trim() || "idrisi-api", jwksUrl }
    : null;
  const cerbosUrl = env["CERBOS_URL"]?.trim() || null;
  if (cerbosUrl !== null) {
    // One PDP, or several in priority order: `url,url` or `name=url,name=url`.
    const urls = cerbosUrl.split(",").map((item) => item.trim().replace(/^[\w-]+=(?=https?:)/, ""));
    if (urls.some((url) => !/^https?:\/\/[^\s,]+$/.test(url))) {
      throw new ApiConfigError(
        "CERBOS_URL must be one or more http:// or https:// URLs, separated by commas",
      );
    }
  }
  const redisUrl = env["REDIS_URL"]?.trim() || null;
  if (redisUrl !== null && !/^rediss?:\/\//.test(redisUrl)) {
    throw new ApiConfigError("REDIS_URL must start with redis:// or rediss://");
  }
  return {
    host,
    port,
    logLevel: logLevel as ApiLogLevel,
    corsOrigins,
    viewers: { defaultRole, devRoleSwitcher },
    oidc,
    cerbosUrl,
    db: dbConfigFromEnv(env as NodeJS.ProcessEnv),
    realtime: {
      redisUrl,
      stream: env["REDIS_TRACKS_STREAM"]?.trim() || "idrisi.tracks",
      alertsStream: env["REDIS_ALERTS_STREAM"]?.trim() || "idrisi.alerts",
    },
  };
}
