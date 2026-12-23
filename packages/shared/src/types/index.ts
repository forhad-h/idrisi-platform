/**
 * Row types for the core tables (README §8, `packages/db/migrations`).
 * Pure types plus frozen column lists; no runtime dependencies. `api.ts`
 * holds the API's wire types (Plan 04).
 */
export * from "./alert.js";
export * from "./api.js";
export * from "./audit-log.js";
export * from "./entity.js";
export * from "./geo.js";
export * from "./geofence.js";
export * from "./news-event.js";
export * from "./rule.js";
export * from "./track.js";

import { ALERT_COLUMNS } from "./alert.js";
import { AUDIT_LOG_COLUMNS } from "./audit-log.js";
import { ENTITY_COLUMNS } from "./entity.js";
import { GEOFENCE_COLUMNS } from "./geofence.js";
import { NEWS_EVENT_COLUMNS } from "./news-event.js";
import { RULE_COLUMNS, RULE_PRESENCE_COLUMNS } from "./rule.js";
import { TRACK_COLUMNS } from "./track.js";

/** Every table and its columns: README §8's six, then later migrations' (0005 rules). */
export const TABLE_COLUMNS = Object.freeze({
  entities: ENTITY_COLUMNS,
  tracks: TRACK_COLUMNS,
  geofences: GEOFENCE_COLUMNS,
  alerts: ALERT_COLUMNS,
  news_events: NEWS_EVENT_COLUMNS,
  audit_log: AUDIT_LOG_COLUMNS,
  rules: RULE_COLUMNS,
  rule_presence: RULE_PRESENCE_COLUMNS,
} as const);

export type TableName = keyof typeof TABLE_COLUMNS;
