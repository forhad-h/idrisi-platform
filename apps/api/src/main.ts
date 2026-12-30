/**
 * API entry point: reads the environment, opens the Postgres pool, listens,
 * and closes both cleanly on SIGTERM / SIGINT.
 *
 *   pnpm -F @idrisi/api dev     # watch mode, from source
 *   node dist/main.js           # the bundled container entry point
 */
import { createTokenVerifier } from "bayt-al-hikma/auth";
import { createRemoteJWKSet } from "jose";
import type { Endpoint, SwitchEvent } from "bayt-al-hikma/failover";
import { telemetrySettingsFromEnv } from "bayt-al-hikma/telemetry";
import { OtlpLogStream, startTelemetry } from "bayt-al-hikma/telemetry-node";
import { Redis } from "ioredis";

import { builtInAuthorizer, cerbosAuthorizer } from "./security/authz.js";
import { ApiConfigError, apiConfigFromEnv } from "./config.js";
import { DbConfigError, createDbPool } from "./db/client.js";
import { AlertHub, TrackHub } from "./realtime/hub.js";
import { AlertStreamReader, TrackStreamReader } from "./realtime/stream.js";
import { SERVICE, buildServer } from "./server.js";

function fatal(msg: string, error: Error): void {
  process.stderr.write(
    `${JSON.stringify({ time: new Date().toISOString(), service: SERVICE, level: "error", msg, error: error.name, detail: error.message })}\n`,
  );
}

async function main(): Promise<void> {
  // First: spans and metrics (OTLP to the Collector when
  // OTEL_EXPORTER_OTLP_ENDPOINT is set, otherwise nothing).
  const settings = telemetrySettingsFromEnv(process.env, {
    serviceName: SERVICE,
    serviceVersion: process.env["IDRISI_VERSION"] || "0.0.0",
    namespace: "idrisi",
    environment: process.env["NODE_ENV"] || "development",
  });
  const telemetry = startTelemetry(settings);
  // The API's log lines also go to the Collector, next to its traces.
  const logStream = settings.exporter === "otlp" ? new OtlpLogStream(settings) : null;
  let config;
  try {
    config = apiConfigFromEnv();
  } catch (error) {
    if (error instanceof ApiConfigError || error instanceof DbConfigError) {
      fatal("invalid configuration", error);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const db = createDbPool(config.db);
  const hub = new TrackHub();
  const alerts = new AlertHub();
  // Plan 16: Cerbos decides who reads what; without it, the built-in role table.
  // With several CERBOS_URLs, decisions fail over between them (bayt-al-hikma/failover).
  // The app's logger doesn't exist yet: it is filled in below.
  const switches: { log?: (event: SwitchEvent<Endpoint>) => void } = {};
  const authorizer = config.cerbosUrl
    ? cerbosAuthorizer(config.cerbosUrl, { onSwitch: (event) => switches.log?.(event) })
    : builtInAuthorizer;
  const app = await buildServer({
    db,
    logLevel: config.logLevel,
    logStream,
    corsOrigins: config.corsOrigins,
    viewers: config.viewers,
    // Plan 16: sign-in, when an OIDC provider is configured.
    tokens: config.oidc
      ? createTokenVerifier({
          issuer: config.oidc.issuer,
          audience: config.oidc.audience,
          // Inside compose the issuer's URL is the browser's; keys come from the network name.
          ...(config.oidc.jwksUrl
            ? { jwks: createRemoteJWKSet(new URL(config.oidc.jwksUrl)) }
            : {}),
        })
      : null,
    authorizer,
    ...(config.realtime.redisUrl ? { realtime: { hub, alerts } } : {}),
  });

  let reader: TrackStreamReader | null = null;
  let alertReader: AlertStreamReader | null = null;
  if (config.realtime.redisUrl) {
    // Its own connection: XREAD BLOCK holds it. ioredis reconnects by itself;
    // the reader retries while it does.
    const redis = new Redis(config.realtime.redisUrl, { maxRetriesPerRequest: 1 });
    redis.on("error", () => {});
    reader = new TrackStreamReader({
      redis,
      stream: config.realtime.stream,
      onPoints: (points) => hub.publish(points),
      log: (level, msg, detail) => app.log[level](detail ?? {}, msg),
    });
    reader.start();
    const alertRedis = new Redis(config.realtime.redisUrl, { maxRetriesPerRequest: 1 });
    alertRedis.on("error", () => {});
    alertReader = new AlertStreamReader({
      redis: alertRedis,
      stream: config.realtime.alertsStream,
      onAlerts: (items) => alerts.publish(items),
      log: (level, msg, detail) => app.log[level](detail ?? {}, msg),
    });
    alertReader.start();
    app.log.info(
      { stream: config.realtime.stream, alerts_stream: config.realtime.alertsStream },
      "live feed: reading streams",
    );
  }

  if (config.oidc) {
    app.log.info({ issuer: config.oidc.issuer, audience: config.oidc.audience }, "sign-in on");
  } else {
    app.log.warn(
      { role: config.viewers.defaultRole },
      "OIDC_ISSUER not set: no sign-in, every request runs as the default role",
    );
  }
  switches.log = (event) =>
    app.log.warn(
      { from: event.from?.name, to: event.to.name, reason: event.reason, detail: event.detail },
      "access decisions moved to another Cerbos",
    );
  if (authorizer.source === "built-in") {
    app.log.warn(
      "CERBOS_URL not set: access decisions come from the built-in role table (dev only)",
    );
  } else {
    app.log.info({ cerbos: config.cerbosUrl }, "access decisions from Cerbos");
  }
  await app.listen({ host: config.host, port: config.port });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, "api stopping");
    try {
      await reader?.stop();
      await alertReader?.stop();
      await app.close();
      authorizer.close?.();
      await db.end();
      await logStream?.flush();
      await telemetry.shutdown();
    } catch (error) {
      fatal("unclean shutdown", error as Error);
      process.exitCode = 1;
    }
  };
  process.once("SIGTERM", () => void stop("SIGTERM"));
  process.once("SIGINT", () => void stop("SIGINT"));
}

main().catch((error: unknown) => {
  fatal("api crashed", error instanceof Error ? error : new Error(String(error)));
  process.exit(1);
});
