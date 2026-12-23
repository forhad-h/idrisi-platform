/**
 * API entry point: reads the environment, opens the Postgres pool, listens,
 * and closes both cleanly on SIGTERM / SIGINT.
 *
 *   pnpm -F @idrisi/api dev     # watch mode, from source
 *   node dist/main.js           # the bundled container entry point
 */
import { Redis } from "ioredis";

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
  const app = await buildServer({
    db,
    logLevel: config.logLevel,
    corsOrigins: config.corsOrigins,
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
      await db.end();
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
