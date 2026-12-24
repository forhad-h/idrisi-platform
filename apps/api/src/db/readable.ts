/**
 * Plan 16: SQL predicates that keep rows above the viewer's clearance out of
 * query results. Each takes the parameter number of a `text[]` of readable
 * classification codes; a NULL array means no filter (workers, scripts).
 * Unlabelled rows count as UNCLASSIFIED.
 */

export interface Readable {
  /** Classification codes the viewer may read. Absent: no filter. */
  readonly readable?: readonly string[];
}

export const readableParam = (o: Readable): string[] | null =>
  o.readable ? [...o.readable] : null;

const label = (column: string) => `COALESCE(${column}, 'UNCLASSIFIED')`;
const allowed = (n: number) => `$${n}::text[]`;

/** For a query over `entities e`. */
export const readableEntity = (n: number) =>
  `(${allowed(n)} IS NULL OR ${label("e.classification")} = ANY(${allowed(n)}))`;

/** For a query over `tracks t`: the point's entity must be readable. */
export const readableTrack = (n: number) =>
  `(${allowed(n)} IS NULL OR EXISTS (SELECT 1 FROM entities re WHERE re.id = t.entity_id
     AND ${label("re.classification")} = ANY(${allowed(n)})))`;

/** For a query over `geofences` (unaliased). */
export const readableGeofence = (n: number) =>
  `(${allowed(n)} IS NULL OR ${label("geofences.classification")} = ANY(${allowed(n)}))`;

/** For a query over `rules` (unaliased): its geofence must be readable. */
export const readableRule = (n: number) =>
  `(${allowed(n)} IS NULL OR rules.geofence_id IS NULL OR EXISTS (SELECT 1 FROM geofences rg
     WHERE rg.id = rules.geofence_id AND ${label("rg.classification")} = ANY(${allowed(n)})))`;

/** For a query over `alerts` (unaliased): its entity and geofence must both be readable. */
export const readableAlert = (n: number) =>
  `(${allowed(n)} IS NULL OR (
     (alerts.entity_id IS NULL OR EXISTS (SELECT 1 FROM entities ae WHERE ae.id = alerts.entity_id
       AND ${label("ae.classification")} = ANY(${allowed(n)})))
     AND (alerts.geofence_id IS NULL OR EXISTS (SELECT 1 FROM geofences ag
       WHERE ag.id = alerts.geofence_id AND ${label("ag.classification")} = ANY(${allowed(n)})))))`;
