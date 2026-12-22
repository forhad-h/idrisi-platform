/**
 * The worker publishes position events v1 (`bayt-al-hikma/contracts`); the
 * map speaks the API's `TrackPoint`. This is the one place that maps
 * between them.
 */
import { parsePositionEvent, type PositionEvent } from "bayt-al-hikma/contracts";
import { isValidCell } from "bayt-al-hikma/h3";
import type { TrackPoint } from "@idrisi/shared";

/** The `TrackPoint` for an event, or null when it carries no al-Idrisi entity id. */
export function eventToTrackPoint(event: PositionEvent): TrackPoint | null {
  const meta = event.asset_metadata ?? {};
  const entityId = meta["entity_id"];
  if (typeof entityId !== "string" || entityId === "") return null;
  const cell = meta["h3_cell"];
  return {
    entity_id: entityId,
    ts: new Date(event.ts).toISOString(),
    geom: { type: "Point", coordinates: [event.lon, event.lat] },
    altitude_m: event.altitude_m ?? null,
    velocity_mps: event.speed_mps ?? null,
    heading_deg: event.heading_deg ?? null,
    accuracy_m: event.accuracy_m ?? null,
    h3_cell: isValidCell(cell) ? cell : null,
    source: event.source,
  };
}

/** Parses one stream entry's JSON into a point; null for anything unusable. */
export function entryToTrackPoint(json: string | undefined): TrackPoint | null {
  if (json === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = parsePositionEvent(value);
  return parsed.ok ? eventToTrackPoint(parsed.event) : null;
}
