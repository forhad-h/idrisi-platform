/**
 * The audit log writer and checker (Plan 16), on bayt-al-hikma/audit.
 *
 * Appends are serialised with a transaction-scoped advisory lock, so each row
 * chains to the row before it by `seq`. The table refuses UPDATE, DELETE and
 * TRUNCATE (migration 0006); `verifyAuditLog` recomputes every hash.
 */
import { randomUUID } from "node:crypto";

import { auditHash, verifyAuditChain, type AuditChainCheck } from "bayt-al-hikma/audit";
import type pg from "pg";

import type { Queryable } from "../db/client.js";

/** pg_advisory_xact_lock key for audit appends ("idrisi a" as a 64-bit int). */
export const AUDIT_LOCK_KEY = "7594320668886900833";

export type AuditOutcome = "ok" | "denied" | "error";

export interface AuditEvent {
  readonly actor: string;
  readonly role: string;
  /** What happened, e.g. `view_entity` or `geofences.create`. */
  readonly action: string;
  readonly resourceType?: string | null;
  readonly resourceId?: string | null;
  readonly outcome: AuditOutcome;
  readonly details?: Readonly<Record<string, unknown>> | null;
  /** The caller's address and browser, when known. */
  readonly ip?: string | null;
  readonly userAgent?: string | null;
}

/** Writes one event to the chain. */
export type AuditSink = (event: AuditEvent) => Promise<void>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The hashed content of a row, exactly as stored and as read back. */
export interface AuditRecord {
  readonly id: string;
  readonly ts: string;
  readonly actor: string | null;
  readonly role: string | null;
  readonly action: string;
  readonly resource_type: string | null;
  readonly resource_id: string | null;
  readonly outcome: string | null;
  readonly details: Readonly<Record<string, unknown>> | null;
  /**
   * Present only when known, so rows written before these were recorded
   * still hash the same.
   */
  readonly ip_address?: string;
  readonly user_agent?: string;
}

const USER_AGENT_MAX = 512;

export function toAuditRecord(event: AuditEvent, id: string, ts: Date): AuditRecord {
  const rawId = event.resourceId ?? null;
  const resourceId = rawId !== null && UUID.test(rawId) ? rawId.toLowerCase() : null;
  const details =
    rawId !== null && resourceId === null
      ? { ...event.details, resource: rawId }
      : (event.details ?? null);
  return {
    id,
    ts: ts.toISOString(),
    actor: event.actor,
    role: event.role,
    action: event.action,
    resource_type: event.resourceType ?? null,
    resource_id: resourceId,
    outcome: event.outcome,
    details: details && Object.keys(details).length > 0 ? details : null,
    ...(event.ip ? { ip_address: event.ip } : {}),
    ...(event.userAgent ? { user_agent: event.userAgent.slice(0, USER_AGENT_MAX) } : {}),
  };
}

/** An AuditSink that appends to `audit_log` through `pool`. */
export function postgresAuditSink(pool: Pick<pg.Pool, "connect">): AuditSink {
  return async (event) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [AUDIT_LOCK_KEY]);
      const prev = await client.query<{ hash: string }>(
        "SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1",
      );
      const prevHash = prev.rows[0]?.hash ?? null;
      // Store the address as Postgres prints it, so it reads back identically.
      let ip: string | null = null;
      if (event.ip) {
        const parsed = await client
          .query<{ ip: string }>("SELECT host($1::inet) AS ip", [event.ip])
          .catch(() => null);
        ip = parsed?.rows[0]?.ip ?? null;
      }
      const record = toAuditRecord({ ...event, ip }, randomUUID(), new Date());
      const hash = await auditHash(prevHash, { ...record });
      await client.query(
        `INSERT INTO audit_log
           (id, ts, actor, role, action, resource_type, resource_id, outcome, details,
            ip_address, user_agent, prev_hash, hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          record.id,
          record.ts,
          record.actor,
          record.role,
          record.action,
          record.resource_type,
          record.resource_id,
          record.outcome,
          record.details === null ? null : JSON.stringify(record.details),
          record.ip_address ?? null,
          record.user_agent ?? null,
          prevHash,
          hash,
        ],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
}

interface AuditSqlRow {
  id: string;
  ts: Date;
  actor: string | null;
  role: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  outcome: string | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  prev_hash: string | null;
  hash: string;
  seq: string;
}

const SELECT_ROWS = `SELECT id, ts, actor, role, action, resource_type, resource_id, outcome,
  details, host(ip_address) AS ip_address, user_agent, prev_hash, hash, seq FROM audit_log`;

function fromRow(row: AuditSqlRow): AuditRecord {
  return {
    id: row.id,
    ts: row.ts.toISOString(),
    actor: row.actor,
    role: row.role,
    action: row.action,
    resource_type: row.resource_type,
    resource_id: row.resource_id,
    outcome: row.outcome,
    details: row.details,
    ...(row.ip_address !== null ? { ip_address: row.ip_address } : {}),
    ...(row.user_agent !== null ? { user_agent: row.user_agent } : {}),
  };
}

/** Recomputes the whole chain, oldest first, in pages. */
export async function verifyAuditLog(db: Queryable, pageSize = 1000): Promise<AuditChainCheck> {
  async function* rows() {
    let after = "0";
    for (;;) {
      const page = await db.query<AuditSqlRow>(
        `${SELECT_ROWS} WHERE seq > $1::bigint ORDER BY seq LIMIT $2`,
        [after, pageSize],
      );
      for (const row of page.rows) {
        yield { prevHash: row.prev_hash, hash: row.hash, record: { ...fromRow(row) } };
      }
      const last = page.rows.at(-1);
      if (!last || page.rows.length < pageSize) return;
      after = String(last.seq);
    }
  }
  return verifyAuditChain(rows());
}

export interface AuditEntry extends AuditRecord {
  readonly seq: string;
}

/** The newest entries, newest first. */
export async function recentAudit(db: Queryable, limit: number): Promise<AuditEntry[]> {
  const res = await db.query<AuditSqlRow>(`${SELECT_ROWS} ORDER BY seq DESC LIMIT $1`, [limit]);
  return res.rows.map((row) => ({ ...fromRow(row), seq: String(row.seq) }));
}
