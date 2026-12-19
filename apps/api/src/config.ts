/**
 * The API's settings, read once from the environment at startup (every
 * variable is in `.env.example`).
 */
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
  readonly db: DbConfig;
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
  return {
    host,
    port,
    logLevel: logLevel as ApiLogLevel,
    corsOrigins,
    db: dbConfigFromEnv(env as NodeJS.ProcessEnv),
  };
}
