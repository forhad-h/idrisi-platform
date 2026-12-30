/**
 * Worker entry point: reads the environment, connects to Postgres and Redis,
 * starts the OpenSky schedule, and shuts down cleanly on SIGTERM / SIGINT.
 *
 *   pnpm -F @idrisi/worker dev     # watch mode, from source
 *   node dist/main.js              # the bundled container entry point
 */
import { Redis } from "ioredis";

import { OpenSkyClient, creditsPerRequest, openSkyBoxAreaSqDeg } from "bayt-al-hikma/opensky";
import { fetchUsgsFeed } from "bayt-al-hikma/usgs";

import { connect, createJsonLogger, redactUrl, teeLog } from "@idrisi/db";
import { telemetrySettingsFromEnv } from "bayt-al-hikma/telemetry";
import { OtlpLogStream, startTelemetry } from "bayt-al-hikma/telemetry-node";

import { ConfigError, configFromEnv } from "./config.js";
import { runOpenSkyTick, type BackoffStore } from "./jobs/opensky.js";
import { createPublisher } from "./realtime/publish.js";
import {
  ALERTS_QUEUE,
  ALERTS_SCHEDULER_ID,
  OPENSKY_QUEUE,
  OPENSKY_SCHEDULER_ID,
  USGS_QUEUE,
  USGS_SCHEDULER_ID,
  startSchedule,
} from "./queue.js";
import { runUsgsTick } from "./jobs/usgs.js";
import { runAlertEvaluation } from "./alerts/evaluate.js";
import { createNotifier } from "./alerts/notify.js";
import { createAlertPublisher } from "./alerts/publish.js";

const SERVICE = "idrisi-worker";
const VERSION = process.env["IDRISI_VERSION"] || "0.0.0";
const BACKOFF_KEY = "idrisi:opensky:backoff-until";

function redisBackoff(redis: Redis): BackoffStore {
  return {
    async get() {
      const value = await redis.get(BACKOFF_KEY);
      return value === null ? null : Number(value);
    },
    async set(untilMs) {
      const ttl = Math.max(1, Math.ceil(untilMs - Date.now()));
      await redis.set(BACKOFF_KEY, String(untilMs), "PX", ttl);
    },
  };
}

async function main(): Promise<void> {
  // First: spans and metrics from everything below (OTLP to the Collector
  // when OTEL_EXPORTER_OTLP_ENDPOINT is set, otherwise nothing).
  const settings = telemetrySettingsFromEnv(process.env, {
    serviceName: SERVICE,
    serviceVersion: VERSION,
    namespace: "idrisi",
    environment: process.env["NODE_ENV"] || "development",
  });
  const telemetry = startTelemetry(settings);
  // The worker's log lines also go to the Collector, next to its traces.
  const logStream = settings.exporter === "otlp" ? new OtlpLogStream(settings) : null;
  let config;
  try {
    config = configFromEnv();
  } catch (error) {
    if (error instanceof ConfigError) {
      createJsonLogger(SERVICE)({
        level: "error",
        msg: "invalid configuration",
        detail: error.message,
      });
      process.exitCode = 1;
      return;
    }
    throw error;
  }
  const log = createJsonLogger(SERVICE, { minLevel: config.logLevel, write: teeLog(logStream) });
  const { opensky } = config;

  const sql = connect(config.databaseUrl, {
    max: config.databasePoolMax,
    applicationName: SERVICE,
    log,
  });
  // BullMQ needs maxRetriesPerRequest: null for its blocking commands.
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  redis.on("error", (error) => log({ level: "warn", msg: "redis error", detail: error.message }));

  const client = new OpenSkyClient({
    apiUrl: opensky.apiUrl,
    tokenUrl: opensky.tokenUrl,
    timeoutMs: opensky.timeoutMs,
    ...(opensky.credentials ? { credentials: opensky.credentials } : {}),
  });

  log({
    level: "info",
    msg: "worker starting",
    database_url: redactUrl(config.databaseUrl),
    opensky_enabled: opensky.enabled,
    opensky_auth: client.auth,
    opensky_bbox: opensky.bbox,
    opensky_bbox_sq_deg: Number(openSkyBoxAreaSqDeg(opensky.bbox).toFixed(2)),
    opensky_credits_per_request: creditsPerRequest(opensky.bbox),
    opensky_interval_ms: opensky.intervalMs,
    h3_resolution: config.h3Resolution,
    tracks_stream: config.tracksStream.name,
    usgs_enabled: config.usgs.enabled,
    usgs_feed_url: config.usgs.feedUrl,
    alerts_enabled: config.alerts.enabled,
    alert_channels: config.alerts.channels,
  });

  const publish = createPublisher({
    redis,
    stream: config.tracksStream.name,
    maxLen: config.tracksStream.maxLen,
  });

  const schedule = await startSchedule({
    connection: redis,
    queueName: OPENSKY_QUEUE,
    schedulerId: OPENSKY_SCHEDULER_ID,
    everyMs: opensky.intervalMs,
    enabled: opensky.enabled,
    log,
    run: () =>
      runOpenSkyTick({
        client,
        sql,
        bbox: opensky.bbox,
        resolution: config.h3Resolution,
        log,
        backoff: redisBackoff(redis),
        publish,
      }),
  });

  const usgsEtag = { value: null as string | null };
  const usgsSchedule = await startSchedule({
    connection: redis,
    queueName: USGS_QUEUE,
    schedulerId: USGS_SCHEDULER_ID,
    everyMs: config.usgs.intervalMs,
    enabled: config.usgs.enabled,
    log,
    run: () =>
      runUsgsTick({
        fetchFeed: (etag) =>
          fetchUsgsFeed(config.usgs.feedUrl, { etag, userAgent: "idrisi-worker" }),
        sql,
        resolution: config.h3Resolution,
        log,
        publish,
        etag: usgsEtag,
      }),
  });

  const alertSchedule = await startSchedule({
    connection: redis,
    queueName: ALERTS_QUEUE,
    schedulerId: ALERTS_SCHEDULER_ID,
    everyMs: config.alerts.intervalMs,
    enabled: config.alerts.enabled,
    log,
    run: () =>
      runAlertEvaluation({
        sql,
        log,
        notify: createNotifier({
          enabled: config.alerts.channels,
          webhookUrl: config.alerts.webhookUrl,
          log,
        }),
        publish: createAlertPublisher({ redis, stream: config.alerts.stream, maxLen: 10_000 }),
      }),
  });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log({ level: "info", msg: "worker stopping", signal });
    try {
      await schedule.close();
      await alertSchedule.close();
      await usgsSchedule.close();
      await sql.end({ timeout: 5 });
      redis.disconnect();
      await logStream?.flush();
      await telemetry.shutdown();
      log({ level: "info", msg: "worker stopped" });
    } catch (error) {
      log({ level: "error", msg: "unclean shutdown", detail: (error as Error).message });
      process.exitCode = 1;
    }
  };
  process.once("SIGTERM", () => void stop("SIGTERM"));
  process.once("SIGINT", () => void stop("SIGINT"));
}

main().catch((error: unknown) => {
  const err = error instanceof Error ? error : new Error(String(error));
  createJsonLogger(SERVICE)({
    level: "error",
    msg: "worker crashed",
    error: err.name,
    detail: err.message,
  });
  process.exit(1);
});
