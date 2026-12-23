/**
 * The alert evaluator (Plan 12), run every `ALERT_EVAL_INTERVAL_MS` by the
 * BullMQ scheduler: for each active rule, which entities are inside its
 * geofence now? An entity that is inside and was not before (per
 * `rule_presence`) fires an alert. Staying inside fires nothing; leaving and
 * coming back fires again.
 *
 * "Now" is each entity's newest point if it is at most `seenWithinMs` old.
 * An entity that goes quiet keeps its presence (no alert when it is heard
 * from again in the same place), until it has been quiet for
 * `forgetAfterMs`. Containment is `bayt-al-hikma/geofence` (H3 prefilter,
 * exact point-in-polygon) over the stored coverings.
 *
 * The database work is one transaction; notifying and publishing happen
 * after it commits, so a slow webhook never holds locks and an alert is
 * never sent for a write that rolled back.
 */
import type { Logger, Sql } from "@idrisi/db";
import type { AlertSeverity, AlertSummary, JsonObject, NotifyChannel } from "@idrisi/shared";

import type { GeoJsonPolygon } from "bayt-al-hikma/geo";
import { GeofenceIndex, coveringFor, type IndexedGeofence } from "bayt-al-hikma/geofence";
import { bigIntToCell } from "bayt-al-hikma/h3";
import { withSpan } from "bayt-al-hikma/telemetry";

import { alertsFired, tracer } from "../telemetry/index.js";

export interface AlertEvalDeps {
  readonly sql: Sql;
  readonly log: Logger;
  /** Sends one alert on the rule's channels; must not throw. */
  readonly notify?: (alert: AlertSummary, channels: readonly NotifyChannel[]) => Promise<void>;
  /** Pushes new alerts to the live feed (Redis Stream); failures are logged. */
  readonly publish?: (alerts: readonly AlertSummary[]) => Promise<void>;
  /** @default 120000 */
  readonly seenWithinMs?: number;
  /** @default 3600000 */
  readonly forgetAfterMs?: number;
}

export interface AlertEvalSummary {
  readonly rules: number;
  readonly entities: number;
  readonly inside: number;
  readonly entered: number;
  readonly exited: number;
  readonly durationMs: number;
}

interface RuleSqlRow {
  id: string;
  name: string;
  geofence_id: string;
  geofence_name: string;
  entity_type: string | null;
  severity: AlertSeverity;
  channels: NotifyChannel[];
  geom: GeoJsonPolygon;
  h3_resolution: number | null;
  h3_covering: string[];
}

interface PointSqlRow {
  entity_id: string;
  entity_type: string;
  external_id: string;
  callsign: string | null;
  ts: Date;
  lon: number;
  lat: number;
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

export function toAlertSummary(row: AlertSqlRow): AlertSummary {
  return {
    id: row.id,
    rule_id: row.rule_id,
    entity_id: row.entity_id,
    geofence_id: row.geofence_id,
    severity: row.severity,
    message: row.message,
    context: row.context,
    triggered_at: row.triggered_at.toISOString(),
    acknowledged_at: row.acknowledged_at?.toISOString() ?? null,
  };
}

function indexed(rule: RuleSqlRow): IndexedGeofence {
  if (rule.h3_resolution === null || rule.h3_covering.length === 0) {
    return { id: rule.geofence_id, polygon: rule.geom, covering: coveringFor(rule.geom) };
  }
  return {
    id: rule.geofence_id,
    polygon: rule.geom,
    covering: {
      resolution: rule.h3_resolution,
      cells: rule.h3_covering.map((c) => bigIntToCell(BigInt(c))),
    },
  };
}

const key = (ruleId: string, entityId: string) => `${ruleId}|${entityId}`;

/** One evaluation inside an `alerts.evaluate` span. */
export function runAlertEvaluation(deps: AlertEvalDeps): Promise<AlertEvalSummary> {
  return withSpan(tracer, "alerts.evaluate", {}, async (span) => {
    const summary = await evaluate(deps);
    span.setAttributes({
      "alerts.rules": summary.rules,
      "alerts.entities": summary.entities,
      "alerts.entered": summary.entered,
      "alerts.exited": summary.exited,
    });
    if (summary.entered > 0) alertsFired.add(summary.entered);
    return summary;
  });
}

async function evaluate(deps: AlertEvalDeps): Promise<AlertEvalSummary> {
  const started = Date.now();
  const seenWithinMs = deps.seenWithinMs ?? 120_000;
  const forgetAfterMs = deps.forgetAfterMs ?? 3_600_000;

  const result = await deps.sql.begin(async (tx) => {
    const rules = await tx<RuleSqlRow[]>`
      SELECT r.id, r.name, r.geofence_id, g.name AS geofence_name, r.entity_type, r.severity,
             r.channels, ST_AsGeoJSON(g.geom)::json AS geom, g.h3_resolution,
             g.h3_covering::text[] AS h3_covering
      FROM rules r JOIN geofences g ON g.id = r.geofence_id
      WHERE r.active AND g.active IS NOT FALSE`;
    const ruleIds = rules.map((r) => r.id);

    // Presence of rules that are gone or paused is dropped: switching a rule
    // back on alerts for whoever is inside then.
    await tx`DELETE FROM rule_presence WHERE NOT (rule_id = ANY(${ruleIds}::uuid[]))`;
    // Entities quiet for a long time are forgotten.
    await tx`
      DELETE FROM rule_presence p WHERE NOT EXISTS (
        SELECT 1 FROM tracks t WHERE t.entity_id = p.entity_id
          AND t.ts > now() - ${forgetAfterMs}::bigint * interval '1 millisecond')`;
    if (rules.length === 0) {
      return {
        rules: 0,
        entities: 0,
        inside: 0,
        entered: [] as AlertSummary[],
        exited: 0,
        channels: new Map<string, NotifyChannel[]>(),
      };
    }

    const points = await tx<PointSqlRow[]>`
      SELECT DISTINCT ON (t.entity_id) t.entity_id, e.entity_type, e.external_id, e.callsign,
             t.ts, ST_X(t.geom) AS lon, ST_Y(t.geom) AS lat
      FROM tracks t JOIN entities e ON e.id = t.entity_id
      WHERE t.ts > now() - ${seenWithinMs}::bigint * interval '1 millisecond'
      ORDER BY t.entity_id, t.ts DESC`;

    const byGeofence = new Map<string, RuleSqlRow[]>();
    const geofences = new Map<string, IndexedGeofence>();
    for (const rule of rules) {
      const list = byGeofence.get(rule.geofence_id);
      if (list) list.push(rule);
      else byGeofence.set(rule.geofence_id, [rule]);
      if (!geofences.has(rule.geofence_id)) geofences.set(rule.geofence_id, indexed(rule));
    }
    const index = new GeofenceIndex(geofences.values());

    const inside = new Map<string, { rule: RuleSqlRow; point: PointSqlRow }>();
    for (const point of points) {
      for (const geofenceId of index.containing(point)) {
        for (const rule of byGeofence.get(geofenceId) ?? []) {
          if (rule.entity_type !== null && rule.entity_type !== point.entity_type) continue;
          inside.set(key(rule.id, point.entity_id), { rule, point });
        }
      }
    }

    const present = await tx<{ rule_id: string; entity_id: string }[]>`
      SELECT rule_id, entity_id FROM rule_presence`;
    const presentKeys = new Set(present.map((p) => key(p.rule_id, p.entity_id)));
    const fresh = new Set(points.map((p) => p.entity_id));

    const entering = [...inside.entries()].filter(([k]) => !presentKeys.has(k)).map(([, v]) => v);
    // Only an entity heard from outside has left; a quiet one keeps its presence.
    const leaving = present.filter(
      (p) => fresh.has(p.entity_id) && !inside.has(key(p.rule_id, p.entity_id)),
    );

    if (leaving.length > 0) {
      await tx`
        DELETE FROM rule_presence p
        USING unnest(${leaving.map((l) => l.rule_id)}::uuid[], ${leaving.map((l) => l.entity_id)}::uuid[])
          AS v(rule_id, entity_id)
        WHERE p.rule_id = v.rule_id AND p.entity_id = v.entity_id`;
    }

    let entered: AlertSummary[] = [];
    const channels = new Map<string, NotifyChannel[]>();
    if (entering.length > 0) {
      await tx`
        INSERT INTO rule_presence (rule_id, entity_id)
        SELECT * FROM unnest(${entering.map((e) => e.rule.id)}::uuid[],
                             ${entering.map((e) => e.point.entity_id)}::uuid[])
        ON CONFLICT DO NOTHING`;
      const rows = await tx<AlertSqlRow[]>`
        INSERT INTO alerts (rule_id, entity_id, geofence_id, severity, message, context)
        SELECT v.rule_id::uuid, v.entity_id::uuid, v.geofence_id::uuid, v.severity, v.message,
               v.context::jsonb
        FROM unnest(
          ${entering.map((e) => e.rule.id)}::text[],
          ${entering.map((e) => e.point.entity_id)}::text[],
          ${entering.map((e) => e.rule.geofence_id)}::text[],
          ${entering.map((e) => e.rule.severity)}::text[],
          ${entering.map((e) => `${e.point.callsign?.trim() || e.point.external_id} entered ${e.rule.geofence_name}`)}::text[],
          ${entering.map((e) => JSON.stringify(context(e.rule, e.point)))}::text[]
        ) AS v(rule_id, entity_id, geofence_id, severity, message, context)
        RETURNING id, rule_id, entity_id, geofence_id, severity, message, context,
                  triggered_at, acknowledged_at`;
      entered = rows.map(toAlertSummary);
      for (const e of entering) channels.set(e.rule.id, e.rule.channels);
    }

    return {
      rules: rules.length,
      entities: points.length,
      inside: inside.size,
      entered,
      exited: leaving.length,
      channels,
    };
  });

  for (const alert of result.entered) {
    await deps.notify?.(alert, result.channels.get(alert.rule_id ?? "") ?? ["log"]);
  }
  if (deps.publish && result.entered.length > 0) {
    try {
      await deps.publish(result.entered);
    } catch (error) {
      deps.log({ level: "warn", msg: "alerts not published", detail: (error as Error).message });
    }
  }

  const summary: AlertEvalSummary = {
    rules: result.rules,
    entities: result.entities,
    inside: result.inside,
    entered: result.entered.length,
    exited: result.exited,
    durationMs: Date.now() - started,
  };
  deps.log({
    level: summary.entered > 0 ? "info" : "debug",
    msg: "alert evaluation",
    rules: summary.rules,
    entities: summary.entities,
    inside: summary.inside,
    entered: summary.entered,
    exited: summary.exited,
    duration_ms: summary.durationMs,
  });
  return summary;
}

function context(rule: RuleSqlRow, point: PointSqlRow): JsonObject {
  return {
    rule_name: rule.name,
    geofence_name: rule.geofence_name,
    external_id: point.external_id,
    callsign: point.callsign,
    entity_type: point.entity_type,
    position: { lat: point.lat, lon: point.lon },
    point_ts: point.ts.toISOString(),
  };
}
