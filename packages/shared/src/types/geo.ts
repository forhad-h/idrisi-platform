/**
 * GeoJSON geometries as the platform reads them out of PostGIS
 * (`ST_AsGeoJSON(geom)::json`). Positions are `[longitude, latitude]`
 * (RFC 7946 §3.1.1), WGS84 / SRID 4326, the SRID of every geometry column.
 */
export type Position = [lon: number, lat: number];

export interface PointGeometry {
  readonly type: "Point";
  readonly coordinates: Position;
}

export interface PolygonGeometry {
  readonly type: "Polygon";
  /** Linear rings: the exterior first, then holes. Each ring is closed. */
  readonly coordinates: Position[][];
}

/** A JSONB value. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A JSONB object column (`metadata`, `context`, `raw_payload`). */
export type JsonObject = { [key: string]: Json };
