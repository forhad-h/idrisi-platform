import { columnsOf } from "./columns.js";

/** A row of `audit_log`: append-only and hash-chained (written from Plan 16). */
export interface AuditLogRow {
  readonly id: string;
  readonly ts: Date | null;
  readonly user_id: string | null;
  /** 'view_entity', 'create_geofence', 'ack_alert', … */
  readonly action: string;
  readonly resource_type: string | null;
  readonly resource_id: string | null;
  readonly outcome: string | null;
  readonly ip_address: string | null;
  readonly user_agent: string | null;
  /** `hash` of the previous row; null only for the first row of the chain. */
  readonly prev_hash: string | null;
  readonly hash: string;
  /** Chain order (migration 0006). */
  readonly seq: string;
  /** Who acted, and as which role (Plan 16; no users table yet). */
  readonly actor: string | null;
  readonly role: string | null;
  readonly details: Record<string, unknown> | null;
}

export const AUDIT_LOG_COLUMNS = columnsOf<AuditLogRow>({
  id: true,
  ts: true,
  user_id: true,
  action: true,
  resource_type: true,
  resource_id: true,
  outcome: true,
  ip_address: true,
  user_agent: true,
  prev_hash: true,
  hash: true,
  seq: true,
  actor: true,
  role: true,
  details: true,
});
