/**
 * Earthquakes for the map (Plan 10): the worker stores each USGS event as
 * an entity of type `earthquake` with one point at its epicentre, so the map
 * asks `entities.list` for the last week of them every few minutes.
 */
import type { EntitySummary } from "@idrisi/shared";

export interface Quake {
  readonly id: string;
  readonly lon: number;
  readonly lat: number;
  /** Origin time, epoch ms. */
  readonly ts: number;
  readonly magnitude: number | null;
  readonly depthKm: number | null;
  readonly place: string | null;
  readonly tsunami: boolean;
}

export const QUAKE_WINDOW_MS = 7 * 24 * 3_600_000;
export const QUAKE_REFRESH_MS = 5 * 60_000;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function fromQuakeEntity(entity: EntitySummary): Quake | null {
  const point = entity.last_track;
  if (!point) return null;
  const [lon, lat] = point.geom.coordinates;
  const ts = Date.parse(point.ts);
  if (lon === undefined || lat === undefined || !Number.isFinite(ts)) return null;
  const m = entity.metadata ?? {};
  return {
    id: entity.id,
    lon,
    lat,
    ts,
    magnitude: num(m["magnitude"]),
    depthKm: num(m["depth_km"]),
    place: typeof m["place"] === "string" ? m["place"] : null,
    tsunami: m["tsunami"] === true,
  };
}

/** Marker radius in pixels: bigger for stronger quakes. */
export function quakeRadius(q: Quake): number {
  return Math.max(4, 3 + (q.magnitude ?? 0) * 2.5);
}

/** Red for the last day, orange for the last 3 days, yellow after; fainter with age. */
export function quakeColor(q: Quake, nowMs: number): [number, number, number, number] {
  const ageH = (nowMs - q.ts) / 3_600_000;
  if (ageH < 24) return [239, 68, 68, 200];
  if (ageH < 72) return [249, 115, 22, 170];
  return [234, 179, 8, 130];
}

export function quakeLabel(q: Quake): string {
  const mag = q.magnitude === null ? "M?" : `M${q.magnitude.toFixed(1)}`;
  const depth = q.depthKm === null ? "" : `, ${Math.round(q.depthKm)} km deep`;
  return `${mag} · ${q.place ?? "unknown place"}${depth}${q.tsunami ? " · tsunami flag" : ""}`;
}
