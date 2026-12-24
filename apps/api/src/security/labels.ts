/**
 * Classification labels for the live feed (Plan 16, part 2).
 *
 * Stream events carry ids, not labels, so the API looks each entity's and
 * geofence's classification up itself (it doesn't take the worker's word),
 * caching answers for a minute. Anything it can't label (unknown id, lookup
 * failure) is hidden from everyone: the feed fails closed.
 */
import { highestClassification, normalizeClassification } from "bayt-al-hikma/classification";
import type { AlertSummary, TrackPoint } from "@idrisi/shared";

import type { Queryable } from "../db/client.js";
import type { Viewer } from "./roles.js";

export interface LabelLookup {
  /** Labels for the ids it could find; missing ids have no label. */
  entities(ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
  geofences(ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cachedTable(
  db: Queryable,
  table: "entities" | "geofences",
  ttlMs: number,
  now: () => number,
) {
  const cache = new Map<string, { label: string; until: number }>();
  return async (ids: readonly string[]): Promise<ReadonlyMap<string, string>> => {
    const out = new Map<string, string>();
    const missing: string[] = [];
    const t = now();
    for (const id of new Set(ids)) {
      const hit = cache.get(id);
      if (hit && hit.until > t) out.set(id, hit.label);
      else if (UUID.test(id)) missing.push(id);
    }
    if (missing.length > 0) {
      const res = await db.query<{ id: string; label: string | null }>(
        `SELECT id::text AS id, classification AS label FROM ${table} WHERE id = ANY($1::uuid[])`,
        [missing],
      );
      for (const row of res.rows) {
        const label = normalizeClassification(row.label ?? "UNCLASSIFIED");
        cache.set(row.id, { label, until: t + ttlMs });
        out.set(row.id, label);
      }
      if (cache.size > 100_000) cache.clear();
    }
    return out;
  };
}

/** Labels from the database, cached for `ttlMs`. */
export function databaseLabels(db: Queryable, ttlMs = 60_000, now = Date.now): LabelLookup {
  return {
    entities: cachedTable(db, "entities", ttlMs, now),
    geofences: cachedTable(db, "geofences", ttlMs, now),
  };
}

/** Every id labelled UNCLASSIFIED: for tests and tools with no database. */
export const unclassifiedLabels: LabelLookup = {
  entities: async (ids) => new Map(ids.map((id) => [id, "UNCLASSIFIED"])),
  geofences: async (ids) => new Map(ids.map((id) => [id, "UNCLASSIFIED"])),
};

export function canSee(viewer: Viewer, label: string | undefined): boolean {
  return label !== undefined && viewer.readable.includes(label);
}

export interface LabelledPoint {
  readonly point: TrackPoint;
  readonly label: string | undefined;
}

export async function labelPoints(
  lookup: LabelLookup,
  points: readonly TrackPoint[],
): Promise<LabelledPoint[]> {
  const labels = await lookup.entities(points.map((p) => p.entity_id));
  return points.map((point) => ({ point, label: labels.get(point.entity_id) }));
}

export interface LabelledAlert {
  readonly alert: AlertSummary;
  readonly label: string | undefined;
}

/**
 * An alert is as classified as the highest of its entity and geofence; with
 * either one unknown, it has no label.
 */
export async function labelAlerts(
  lookup: LabelLookup,
  alerts: readonly AlertSummary[],
): Promise<LabelledAlert[]> {
  const ids = (key: "entity_id" | "geofence_id") =>
    alerts.flatMap((a) => (a[key] === null ? [] : [a[key]]));
  const [entities, geofences] = await Promise.all([
    lookup.entities(ids("entity_id")),
    lookup.geofences(ids("geofence_id")),
  ]);
  return alerts.map((alert) => {
    const parts: (string | undefined)[] = [
      alert.entity_id === null ? "UNCLASSIFIED" : entities.get(alert.entity_id),
      alert.geofence_id === null ? "UNCLASSIFIED" : geofences.get(alert.geofence_id),
    ];
    const label = parts.includes(undefined) ? undefined : highestClassification(parts as string[]);
    return { alert, label };
  });
}
