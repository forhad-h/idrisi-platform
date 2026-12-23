/**
 * Pushes new alerts to the Redis Stream `REDIS_ALERTS_STREAM` (default
 * `idrisi.alerts`), one entry per alert with the field `alert` holding the
 * `AlertSummary` JSON. The API tails it and shows each alert in the map as
 * a toast (Plan 12). Capped like the tracks stream; the database keeps every
 * alert.
 */
import type { AlertSummary } from "@idrisi/shared";

import type { StreamWriter } from "../realtime/publish.js";

export const ALERT_FIELD = "alert";

export function createAlertPublisher(options: {
  readonly redis: StreamWriter;
  readonly stream: string;
  readonly maxLen: number;
}): (alerts: readonly AlertSummary[]) => Promise<void> {
  return async (alerts) => {
    if (alerts.length === 0) return;
    const pipeline = options.redis.pipeline();
    for (const alert of alerts) {
      pipeline.xadd(
        options.stream,
        "MAXLEN",
        "~",
        options.maxLen,
        "*",
        ALERT_FIELD,
        JSON.stringify(alert),
      );
    }
    const results = (await pipeline.exec()) ?? [];
    const failed = results.find(([error]) => error !== null);
    if (failed?.[0]) throw failed[0];
  };
}
