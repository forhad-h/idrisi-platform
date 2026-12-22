import { columnsOf } from "./columns.js";
import type { Classification } from "./entity.js";
import type { PolygonGeometry } from "./geo.js";

/** A row of `geofences`: a user-drawn polygon that alerts can fire on. */
export interface GeofenceRow {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly geom: PolygonGeometry;
  readonly classification: Classification | null;
  readonly active: boolean | null;
  readonly created_by: string | null;
  readonly created_at: Date | null;
  /** H3 covering at `h3_resolution` (migration 0004), BIGINT cells. */
  readonly h3_covering: readonly bigint[];
  readonly h3_resolution: number | null;
  readonly updated_at: Date | null;
}

/** A geofence on the wire (`geofences.*`, Plan 11): ISO times, hex H3 cells. */
export interface GeofenceSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly geom: PolygonGeometry;
  readonly classification: Classification | null;
  readonly active: boolean;
  readonly created_at: string | null;
  readonly updated_at: string | null;
  readonly h3_resolution: number | null;
  /** Cells in the covering (the cells themselves stay server-side). */
  readonly h3_cell_count: number;
}

export const GEOFENCE_COLUMNS = columnsOf<GeofenceRow>({
  id: true,
  name: true,
  description: true,
  geom: true,
  classification: true,
  active: true,
  created_by: true,
  created_at: true,
  h3_covering: true,
  h3_resolution: true,
  updated_at: true,
});
