import { columnsOf } from "./columns.js";
import type { JsonObject } from "./geo.js";

export type AlertSeverity = "info" | "warning" | "critical";

/** A row of `alerts`: one rule firing, open until acknowledged. */
export interface AlertRow {
  readonly id: string;
  readonly rule_id: string | null;
  readonly entity_id: string | null;
  readonly geofence_id: string | null;
  readonly severity: AlertSeverity;
  readonly message: string;
  readonly context: JsonObject | null;
  readonly triggered_at: Date | null;
  readonly acknowledged_at: Date | null;
  readonly acknowledged_by: string | null;
}

export const ALERT_COLUMNS = columnsOf<AlertRow>({
  id: true,
  rule_id: true,
  entity_id: true,
  geofence_id: true,
  severity: true,
  message: true,
  context: true,
  triggered_at: true,
  acknowledged_at: true,
  acknowledged_by: true,
});

/** An alert on the wire (`alerts.*` and the live feed): ISO times, names joined in. */
export interface AlertSummary {
  readonly id: string;
  readonly rule_id: string | null;
  readonly entity_id: string | null;
  readonly geofence_id: string | null;
  readonly severity: AlertSeverity;
  readonly message: string;
  readonly context: JsonObject | null;
  readonly triggered_at: string;
  readonly acknowledged_at: string | null;
}
