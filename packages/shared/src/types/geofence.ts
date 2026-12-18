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
});
