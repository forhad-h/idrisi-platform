import { columnsOf } from "./columns.js";
import type { EntitySource } from "./entity.js";
import type { JsonObject, PointGeometry } from "./geo.js";

/**
 * A row of `tracks`, the TimescaleDB hypertable of positions (partitioned
 * on `ts`). `geom` is GeoJSON when selected as `ST_AsGeoJSON(geom)::json`.
 */
export interface TrackRow {
  readonly entity_id: string | null;
  readonly ts: Date;
  readonly geom: PointGeometry;
  readonly altitude_m: number | null;
  readonly velocity_mps: number | null;
  readonly heading_deg: number | null;
  readonly accuracy_m: number | null;
  /**
   * H3 cell at resolution 7 as a `BIGINT`, computed by the writer with
   * `cellToBigInt(latLngToCell(lat, lon))` from `bayt-al-hikma/h3`. The database
   * clients parse `int8` as `bigint`, so no precision is lost.
   */
  readonly h3_cell: bigint | null;
  readonly source: EntitySource;
  readonly raw_payload: JsonObject | null;
}

/** A track point to insert. */
export type NewTrack = Pick<TrackRow, "entity_id" | "ts" | "geom" | "source"> &
  Partial<Omit<TrackRow, "entity_id" | "ts" | "geom" | "source">>;

export const TRACK_COLUMNS = columnsOf<TrackRow>({
  entity_id: true,
  ts: true,
  geom: true,
  altitude_m: true,
  velocity_mps: true,
  heading_deg: true,
  accuracy_m: true,
  h3_cell: true,
  source: true,
  raw_payload: true,
});
