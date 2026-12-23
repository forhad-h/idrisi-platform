import type { AlertSummary } from "./alert.js";
import type { Classification, EntitySource, EntityType } from "./entity.js";
import type { JsonObject, PointGeometry } from "./geo.js";

/**
 * What the API's `entities.*` and `tracks.*` procedures return (Plan 04).
 *
 * These are wire types: timestamps are ISO-8601 strings and `h3_cell` is the
 * canonical 15-character hex cell (`"872a1072cffffff"`), because JSON has no
 * `Date` or 64-bit integer. Field names follow the database rows.
 */
export interface TrackPoint {
  readonly entity_id: string;
  /** ISO-8601 time of the position. */
  readonly ts: string;
  /** `[longitude, latitude]`, WGS84. */
  readonly geom: PointGeometry;
  readonly altitude_m: number | null;
  readonly velocity_mps: number | null;
  readonly heading_deg: number | null;
  readonly accuracy_m: number | null;
  /** H3 cell (resolution 7) as hex, or null when not indexed. */
  readonly h3_cell: string | null;
  readonly source: EntitySource;
}

/** An entity with its newest position. */
export interface EntitySummary {
  readonly id: string;
  readonly external_id: string;
  readonly source: EntitySource;
  readonly entity_type: EntityType;
  readonly callsign: string | null;
  readonly name: string | null;
  readonly classification: Classification | null;
  readonly metadata: JsonObject | null;
  readonly created_at: string | null;
  readonly updated_at: string | null;
  /** The newest track point, or null when the entity has none. */
  readonly last_track: TrackPoint | null;
}

/**
 * A message on the API's live track feed (Plan 08), the plain WebSocket at
 * `/ws/tracks`. The API sends `tracks` with the points
 * stored since the last message, newest last; clients send nothing.
 */
export interface LiveTracksMessage {
  readonly type: "tracks";
  readonly points: readonly TrackPoint[];
}

/** A new alert on the live feed (Plan 12): the map shows it as a toast. */
export interface LiveAlertMessage {
  readonly type: "alert";
  readonly alert: AlertSummary;
}

/** Everything the live feed sends. */
export type LiveMessage = LiveTracksMessage | LiveAlertMessage;
