/** Rules and alerts storage behind `rules.*` and `alerts.*` (Plan 12). */
import { readableAlert, readableParam, readableRule, type Readable } from "./readable.js";
import type {
  AlertSeverity,
  AlertSummary,
  JsonObject,
  NotifyChannel,
  RuleSummary,
} from "@idrisi/shared";

import { queryRows, type Queryable } from "./client.js";

interface RuleSqlRow {
  id: string;
  name: string;
  geofence_id: string;
  entity_type: string | null;
  trigger: "enter";
  severity: AlertSeverity;
  channels: NotifyChannel[];
  active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface AlertSqlRow {
  id: string;
  rule_id: string | null;
  entity_id: string | null;
  geofence_id: string | null;
  severity: AlertSeverity;
  message: string;
  context: JsonObject | null;
  triggered_at: Date;
  acknowledged_at: Date | null;
}

const toRule = (r: RuleSqlRow): RuleSummary => ({
  ...r,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});

const toAlert = (r: AlertSqlRow): AlertSummary => ({
  ...r,
  triggered_at: r.triggered_at.toISOString(),
  acknowledged_at: r.acknowledged_at?.toISOString() ?? null,
});

const RULE_COLS = `id, name, geofence_id, entity_type, trigger, severity, channels, active,
  created_at, updated_at`;
const ALERT_COLS = `id, rule_id, entity_id, geofence_id, severity, message, context,
  triggered_at, acknowledged_at`;

export interface RuleInput {
  readonly name: string;
  readonly geofenceId: string;
  readonly entityType?: string | null;
  readonly severity?: AlertSeverity;
  readonly channels?: readonly NotifyChannel[];
  readonly active?: boolean;
}

export async function listRules(
  db: Queryable,
  geofenceId?: string,
  options: Readable = {},
): Promise<RuleSummary[]> {
  const rows = await queryRows<RuleSqlRow>(
    db,
    `SELECT ${RULE_COLS} FROM rules WHERE ($1::uuid IS NULL OR geofence_id = $1)
       AND ${readableRule(2)}
     ORDER BY created_at, id`,
    [geofenceId ?? null, readableParam(options)],
  );
  return rows.map(toRule);
}

export async function createRule(db: Queryable, input: RuleInput): Promise<RuleSummary> {
  const rows = await queryRows<RuleSqlRow>(
    db,
    `INSERT INTO rules (name, geofence_id, entity_type, severity, channels, active)
     VALUES ($1, $2, $3, COALESCE($4, 'warning'), COALESCE($5::text[], '{log}'), COALESCE($6, true))
     RETURNING ${RULE_COLS}`,
    [
      input.name,
      input.geofenceId,
      input.entityType ?? null,
      input.severity ?? null,
      input.channels ? [...input.channels] : null,
      input.active ?? null,
    ],
  );
  return toRule(rows[0] as RuleSqlRow);
}

export async function updateRule(
  db: Queryable,
  id: string,
  patch: Partial<Omit<RuleInput, "geofenceId">>,
): Promise<RuleSummary | null> {
  const rows = await queryRows<RuleSqlRow>(
    db,
    `UPDATE rules SET
       name = COALESCE($2, name),
       entity_type = CASE WHEN $3::boolean THEN $4 ELSE entity_type END,
       severity = COALESCE($5, severity),
       channels = COALESCE($6::text[], channels),
       active = COALESCE($7, active),
       updated_at = now()
     WHERE id = $1 RETURNING ${RULE_COLS}`,
    [
      id,
      patch.name ?? null,
      patch.entityType !== undefined,
      patch.entityType ?? null,
      patch.severity ?? null,
      patch.channels ? [...patch.channels] : null,
      patch.active ?? null,
    ],
  );
  return rows[0] ? toRule(rows[0]) : null;
}

export async function deleteRule(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM rules WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function listAlerts(
  db: Queryable,
  options: { readonly unacknowledgedOnly: boolean; readonly limit: number } & Readable,
): Promise<AlertSummary[]> {
  const rows = await queryRows<AlertSqlRow>(
    db,
    `SELECT ${ALERT_COLS} FROM alerts
     WHERE ($1::boolean IS NOT TRUE OR acknowledged_at IS NULL) AND ${readableAlert(3)}
     ORDER BY triggered_at DESC, id LIMIT $2`,
    [options.unacknowledgedOnly, options.limit, readableParam(options)],
  );
  return rows.map(toAlert);
}

export async function unacknowledgedCount(db: Queryable, options: Readable = {}): Promise<number> {
  const rows = await queryRows<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM alerts WHERE acknowledged_at IS NULL AND ${readableAlert(1)}`,
    [readableParam(options)],
  );
  return rows[0]?.n ?? 0;
}

/** Acknowledges an open alert; an already acknowledged one is returned unchanged. */
export async function acknowledgeAlert(
  db: Queryable,
  id: string,
  options: Readable = {},
): Promise<AlertSummary | null> {
  const rows = await queryRows<AlertSqlRow>(
    db,
    `UPDATE alerts SET acknowledged_at = COALESCE(acknowledged_at, now())
     WHERE id = $1 AND ${readableAlert(2)} RETURNING ${ALERT_COLS}`,
    [id, readableParam(options)],
  );
  return rows[0] ? toAlert(rows[0]) : null;
}
