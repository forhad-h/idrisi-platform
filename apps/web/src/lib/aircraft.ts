/**
 * The map's view of an aircraft, built from the API's wire types
 * (`entities.list` gives each entity with its newest point; `tracks.recent`
 * gives new points). Display formatting and dead reckoning come from
 * `bayt-al-hikma`; this file only joins the two API shapes.
 */
import type { EntitySummary, TrackPoint } from "@idrisi/shared";
import { deadReckon } from "bayt-al-hikma/geo";

export interface Aircraft {
  /** The entity id (UUID). */
  readonly id: string;
  /** ICAO24 address, OpenSky's id for the airframe. */
  readonly icao24: string | null;
  readonly callsign: string | null;
  readonly country: string | null;
  readonly lon: number;
  readonly lat: number;
  /** Time of the position, epoch ms. */
  readonly ts: number;
  readonly altitudeM: number | null;
  readonly speedMps: number | null;
  readonly headingDeg: number | null;
}

/** What `entities.list` tells us beyond the position. */
export interface AircraftInfo {
  readonly icao24: string;
  readonly callsign: string | null;
  readonly country: string | null;
}

/** Dead reckoning stops this long after a fix, so a stale aircraft stops rather than flying on. */
export const MAX_DEAD_RECKON_SECONDS = 60;

function fromPoint(point: TrackPoint, info: AircraftInfo | undefined): Aircraft | null {
  const [lon, lat] = point.geom.coordinates;
  const ts = Date.parse(point.ts);
  if (lon === undefined || lat === undefined || !Number.isFinite(ts)) return null;
  return {
    id: point.entity_id,
    icao24: info?.icao24 ?? null,
    callsign: info?.callsign ?? null,
    country: info?.country ?? null,
    lon,
    lat,
    ts,
    altitudeM: point.altitude_m,
    speedMps: point.velocity_mps,
    headingDeg: point.heading_deg,
  };
}

export function infoOf(entity: EntitySummary): AircraftInfo {
  const country = entity.metadata?.["origin_country"];
  return {
    icao24: entity.external_id,
    callsign: entity.callsign,
    country: typeof country === "string" && country !== "" ? country : null,
  };
}

/** An entity with its newest point as an aircraft, or null when it has no point. */
export function fromEntity(entity: EntitySummary): Aircraft | null {
  return entity.last_track ? fromPoint(entity.last_track, infoOf(entity)) : null;
}

/**
 * Merges new track points into the aircraft by id. A point replaces the
 * aircraft's position only when it is newer. Returns how many points
 * belonged to aircraft we have no details for yet (callsign, country).
 */
export function applyPoints(
  aircraft: Map<string, Aircraft>,
  info: ReadonlyMap<string, AircraftInfo>,
  points: readonly TrackPoint[],
): { changed: number; unknown: number } {
  let changed = 0;
  let unknown = 0;
  for (const point of points) {
    const current = aircraft.get(point.entity_id);
    const known = info.get(point.entity_id);
    if (!known) unknown += 1;
    const next = fromPoint(point, known);
    if (!next || (current && current.ts >= next.ts)) continue;
    aircraft.set(point.entity_id, next);
    changed += 1;
  }
  return { changed, unknown };
}

/** Removes aircraft whose newest point is older than `maxAgeMs`. Returns how many went. */
export function pruneStale(
  aircraft: Map<string, Aircraft>,
  nowMs: number,
  maxAgeMs: number,
): number {
  let removed = 0;
  for (const [id, a] of aircraft) {
    if (nowMs - a.ts > maxAgeMs) {
      aircraft.delete(id);
      removed += 1;
    }
  }
  return removed;
}

/** Where to draw an aircraft now: its last fix moved along its heading (`bayt-al-hikma/geo`). */
export function drawPosition(a: Aircraft, nowMs: number): [lon: number, lat: number] {
  const p = deadReckon(
    { lat: a.lat, lon: a.lon, speedMps: a.speedMps, headingDeg: a.headingDeg },
    (nowMs - a.ts) / 1000,
    MAX_DEAD_RECKON_SECONDS,
  );
  return [p.lon, p.lat];
}

/**
 * A legend band's lower edge in round thousands of feet: the bands are set in
 * metres, and "9,843 ft+" reads like a mistake. Display only.
 */
export function legendAltitude(metres: number): string {
  const feet = Math.round((metres * 3.28084) / 1000) * 1000;
  return `≈${feet.toLocaleString("en-US")} ft+`;
}
