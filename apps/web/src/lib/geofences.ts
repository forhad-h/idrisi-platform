/**
 * The map's geofences (Plan 11): load them, save a drawn one, delete one,
 * and count the aircraft inside each. The counts use the aircraft already on
 * the map (`bayt-al-hikma/geo` point-in-polygon), so they follow the live
 * positions without another request; `geofences.inside` on the API is the
 * exact, database-side answer.
 */
import { pointInPolygon, type GeoJsonPolygon } from "bayt-al-hikma/geo";
import type { GeofenceSummary, PolygonGeometry } from "@idrisi/shared";

import type { Aircraft } from "./aircraft";

export interface GeofenceApi {
  list(): Promise<GeofenceSummary[]>;
  create(input: { name: string; geom: PolygonGeometry }): Promise<GeofenceSummary>;
  remove(id: string): Promise<unknown>;
}

/** A closed polygon from the corners clicked on the map, `[lon, lat]` each. */
export function polygonFromCorners(
  corners: readonly (readonly [number, number])[],
): PolygonGeometry {
  if (corners.length < 3) throw new Error("A geofence needs at least 3 corners");
  const ring = corners.map(([lon, lat]) => [lon, lat] as [number, number]);
  const first = ring[0] as [number, number];
  ring.push([first[0], first[1]]);
  return { type: "Polygon", coordinates: [ring] };
}

/** How many aircraft are inside each geofence, keyed by geofence id. */
export function countInside(
  geofences: readonly GeofenceSummary[],
  aircraft: readonly Aircraft[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const g of geofences) {
    const polygon = g.geom as GeoJsonPolygon;
    let n = 0;
    for (const a of aircraft) if (pointInPolygon({ lat: a.lat, lon: a.lon }, polygon)) n += 1;
    counts.set(g.id, n);
  }
  return counts;
}
