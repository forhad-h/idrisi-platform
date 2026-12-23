import type { AlertSeverity } from "./alert.js";
import { columnsOf } from "./columns.js";

/** What makes a rule fire. Only entering its geofence, for now (Plan 12). */
export type RuleTrigger = "enter";

/** A notification adapter (`NOTIFY_CHANNELS`). */
export type NotifyChannel = "log" | "webhook";

/** A row of `rules` (migration 0005): alert when an entity enters a geofence. */
export interface RuleRow {
  readonly id: string;
  readonly name: string;
  readonly geofence_id: string;
  /** Only entities of this type; null for every type. */
  readonly entity_type: string | null;
  readonly trigger: RuleTrigger;
  readonly severity: AlertSeverity;
  readonly channels: readonly NotifyChannel[];
  readonly active: boolean;
  readonly created_at: Date;
  readonly updated_at: Date;
}

export const RULE_COLUMNS = columnsOf<RuleRow>({
  id: true,
  name: true,
  geofence_id: true,
  entity_type: true,
  trigger: true,
  severity: true,
  channels: true,
  active: true,
  created_at: true,
  updated_at: true,
});

/** A row of `rule_presence`: an entity inside a rule's geofence since `entered_at`. */
export interface RulePresenceRow {
  readonly rule_id: string;
  readonly entity_id: string;
  readonly entered_at: Date;
}

export const RULE_PRESENCE_COLUMNS = columnsOf<RulePresenceRow>({
  rule_id: true,
  entity_id: true,
  entered_at: true,
});

/** A rule on the wire (`rules.*`): ISO times. */
export type RuleSummary = Omit<RuleRow, "created_at" | "updated_at"> & {
  readonly created_at: string;
  readonly updated_at: string;
};
