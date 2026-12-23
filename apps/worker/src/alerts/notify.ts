/**
 * Sends alerts out (Plan 12). Adapters: `log` (one structured line) and
 * `webhook` (a JSON POST to `NOTIFY_WEBHOOK_URL`); email comes later. An
 * alert goes to the channels its rule names that are also enabled in
 * `NOTIFY_CHANNELS`. A failed send is logged and never stops the evaluator.
 */
import type { Logger } from "@idrisi/db";
import type { AlertSummary, NotifyChannel } from "@idrisi/shared";

export interface NotifierOptions {
  readonly enabled: readonly NotifyChannel[];
  readonly webhookUrl: string | null;
  readonly log: Logger;
  /** @default 5000 */
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

export type Notify = (alert: AlertSummary, channels: readonly NotifyChannel[]) => Promise<void>;

export function createNotifier(options: NotifierOptions): Notify {
  const enabled = new Set(options.enabled);
  const doFetch = options.fetch ?? fetch;
  return async (alert, channels) => {
    for (const channel of channels) {
      if (!enabled.has(channel)) continue;
      if (channel === "log") {
        options.log({
          level: alert.severity === "critical" ? "warn" : "info",
          msg: "alert",
          alert_id: alert.id,
          severity: alert.severity,
          message: alert.message,
          rule_id: alert.rule_id,
          entity_id: alert.entity_id,
          geofence_id: alert.geofence_id,
        });
      } else if (channel === "webhook") {
        if (!options.webhookUrl) continue;
        try {
          const res = await doFetch(options.webhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ type: "alert", alert }),
            signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch (error) {
          options.log({
            level: "warn",
            msg: "alert webhook failed",
            alert_id: alert.id,
            detail: (error as Error).message,
          });
        }
      }
    }
  };
}

/** Parses `NOTIFY_CHANNELS` (comma-separated); unknown names are an error. */
export function parseChannels(raw: string | undefined): NotifyChannel[] {
  const names = (raw ?? "log")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const known: NotifyChannel[] = ["log", "webhook"];
  for (const name of names) {
    if (!known.includes(name as NotifyChannel)) {
      throw new Error(`unknown notification channel ${JSON.stringify(name)} (use log, webhook)`);
    }
  }
  return [...new Set(names)] as NotifyChannel[];
}
