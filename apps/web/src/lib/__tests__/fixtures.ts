import type { EntitySummary, TrackPoint } from "@idrisi/shared";

export function point(
  entityId: string,
  ts: string,
  lon = -73.9,
  lat = 40.7,
  extra: Partial<TrackPoint> = {},
): TrackPoint {
  return {
    entity_id: entityId,
    ts,
    geom: { type: "Point", coordinates: [lon, lat] },
    altitude_m: 3000,
    velocity_mps: 200,
    heading_deg: 90,
    accuracy_m: null,
    h3_cell: null,
    source: "opensky",
    ...extra,
  };
}

export function entity(
  id: string,
  last: TrackPoint | null,
  callsign: string | null = "DAL123",
): EntitySummary {
  return {
    id,
    external_id: `icao-${id}`,
    source: "opensky",
    entity_type: "aircraft",
    callsign,
    name: null,
    classification: "UNCLASSIFIED",
    metadata: { origin_country: "United States" },
    created_at: null,
    updated_at: null,
    last_track: last,
  };
}
