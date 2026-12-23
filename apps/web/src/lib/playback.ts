/**
 * Historical playback (Plan 13): the stored track points of a time window,
 * and where each aircraft was at any moment in it. Between two reports the
 * position is interpolated along the great circle (`bayt-al-hikma/geo`
 * `interpolate`) and the heading turns the short way round; before an
 * aircraft's first report it is not shown, and after its last one it stays
 * for `holdMs`, then disappears.
 */
import type { EntitySummary, TrackPoint } from "@idrisi/shared";
import { interpolate } from "bayt-al-hikma/geo";

import { infoOf, type Aircraft, type AircraftInfo } from "./aircraft";

export interface PlaybackApi {
  range(input: {
    fromMs: number;
    toMs: number;
    after?: { ts: string; entityId: string };
    limit: number;
  }): Promise<TrackPoint[]>;
  listEntities(input: {
    entityType: string;
    seenWithinMs: number;
    limit: number;
  }): Promise<EntitySummary[]>;
}

interface Track {
  readonly t: number[];
  readonly lat: number[];
  readonly lon: number[];
  readonly alt: (number | null)[];
  readonly speed: (number | null)[];
  readonly heading: (number | null)[];
}

export interface Timeline {
  readonly fromMs: number;
  readonly toMs: number;
  readonly tracks: ReadonlyMap<string, Track>;
  readonly info: ReadonlyMap<string, AircraftInfo>;
  /** Points loaded (the window may have held more; see `truncated`). */
  readonly points: number;
  readonly truncated: boolean;
}

export const PAGE = 10_000;
/** A window loads at most this many points. */
export const MAX_POINTS = 300_000;
/** An aircraft stays on the map this long after its last report. */
export const HOLD_MS = 60_000;
export const SPEEDS = [1, 4, 16, 60] as const;

export function buildTimeline(
  fromMs: number,
  toMs: number,
  points: readonly TrackPoint[],
  info: ReadonlyMap<string, AircraftInfo> = new Map(),
  truncated = false,
): Timeline {
  const tracks = new Map<string, Track>();
  for (const p of points) {
    const [lon, lat] = p.geom.coordinates;
    const t = Date.parse(p.ts);
    if (lon === undefined || lat === undefined || !Number.isFinite(t)) continue;
    let track = tracks.get(p.entity_id);
    if (!track) {
      track = { t: [], lat: [], lon: [], alt: [], speed: [], heading: [] };
      tracks.set(p.entity_id, track);
    }
    // Points arrive oldest first; a repeat of the same instant is skipped.
    if (track.t.length > 0 && (track.t.at(-1) as number) >= t) continue;
    track.t.push(t);
    track.lat.push(lat);
    track.lon.push(lon);
    track.alt.push(p.altitude_m);
    track.speed.push(p.velocity_mps);
    track.heading.push(p.heading_deg);
  }
  return { fromMs, toMs, tracks, info, points: points.length, truncated };
}

/** Index of the last report at or before `t`, or -1. */
function lastAtOrBefore(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] as number) <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

const lerp = (a: number | null, b: number | null, f: number) =>
  a === null || b === null ? (a ?? b) : a + (b - a) * f;

/** Interpolates a compass heading the short way round. */
export function lerpHeading(a: number | null, b: number | null, f: number): number | null {
  if (a === null || b === null) return a ?? b;
  const delta = ((b - a + 540) % 360) - 180;
  return (a + delta * f + 360) % 360;
}

/** Every aircraft's position at `t` (epoch ms). Each one's `ts` is `t`, so nothing extrapolates. */
export function positionsAt(timeline: Timeline, t: number, holdMs = HOLD_MS): Aircraft[] {
  const out: Aircraft[] = [];
  for (const [id, tr] of timeline.tracks) {
    const i = lastAtOrBefore(tr.t, t);
    if (i < 0) continue;
    const ti = tr.t[i] as number;
    const info = timeline.info.get(id);
    const base = {
      id,
      icao24: info?.icao24 ?? null,
      callsign: info?.callsign ?? null,
      country: info?.country ?? null,
      ts: t,
    };
    if (i === tr.t.length - 1) {
      if (t - ti > holdMs) continue;
      out.push({
        ...base,
        lat: tr.lat[i] as number,
        lon: tr.lon[i] as number,
        altitudeM: tr.alt[i] ?? null,
        speedMps: tr.speed[i] ?? null,
        headingDeg: tr.heading[i] ?? null,
      });
      continue;
    }
    const tj = tr.t[i + 1] as number;
    const f = (t - ti) / (tj - ti);
    const p = interpolate(
      { lat: tr.lat[i] as number, lon: tr.lon[i] as number, t: ti },
      { lat: tr.lat[i + 1] as number, lon: tr.lon[i + 1] as number, t: tj },
      t,
    );
    out.push({
      ...base,
      lat: p.lat,
      lon: p.lon,
      altitudeM: lerp(tr.alt[i] ?? null, tr.alt[i + 1] ?? null, f),
      speedMps: lerp(tr.speed[i] ?? null, tr.speed[i + 1] ?? null, f),
      headingDeg: lerpHeading(tr.heading[i] ?? null, tr.heading[i + 1] ?? null, f),
    });
  }
  return out;
}

/** Loads a window's points page by page, plus the aircraft details. */
export async function loadTimeline(
  api: PlaybackApi,
  fromMs: number,
  toMs: number,
  nowMs: number = Date.now(),
): Promise<Timeline> {
  const points: TrackPoint[] = [];
  let after: { ts: string; entityId: string } | undefined;
  let truncated = false;
  for (;;) {
    const page = await api.range({ fromMs, toMs, limit: PAGE, ...(after ? { after } : {}) });
    points.push(...page);
    const last = page.at(-1);
    if (page.length < PAGE || !last) break;
    if (points.length >= MAX_POINTS) {
      truncated = true;
      break;
    }
    after = { ts: last.ts, entityId: last.entity_id };
  }
  const entities = await api.listEntities({
    entityType: "aircraft",
    seenWithinMs: Math.max(60_000, nowMs - fromMs),
    limit: 5000,
  });
  const info = new Map(entities.map((e) => [e.id, infoOf(e)]));
  return buildTimeline(fromMs, toMs, points, info, truncated);
}
