import { describe, expect, it } from "vitest";

import type { EntitySummary } from "@idrisi/shared";

import { fromQuakeEntity, quakeColor, quakeLabel, quakeRadius } from "../earthquakes";

const T0 = Date.parse("2026-12-23T00:00:00.000Z");
const entity = {
  id: "q1",
  external_id: "ak0001",
  source: "usgs",
  entity_type: "earthquake",
  callsign: null,
  name: null,
  classification: "UNCLASSIFIED",
  metadata: { magnitude: 4.6, depth_km: 35.4, place: "12 km SSW of Somewhere", tsunami: false },
  created_at: null,
  updated_at: null,
  last_track: {
    entity_id: "q1",
    ts: new Date(T0).toISOString(),
    geom: { type: "Point", coordinates: [-150.1, 61.2] },
    altitude_m: -35400,
    velocity_mps: null,
    heading_deg: null,
    accuracy_m: null,
    h3_cell: null,
    source: "usgs",
  },
} satisfies EntitySummary;

describe("earthquakes", () => {
  it("reads an earthquake entity", () => {
    expect(fromQuakeEntity(entity)).toEqual({
      id: "q1",
      lon: -150.1,
      lat: 61.2,
      ts: T0,
      magnitude: 4.6,
      depthKm: 35.4,
      place: "12 km SSW of Somewhere",
      tsunami: false,
    });
    expect(fromQuakeEntity({ ...entity, last_track: null })).toBeNull();
  });

  it("sizes, colours and labels by magnitude and age", () => {
    const q = fromQuakeEntity(entity);
    if (!q) throw new Error("fixture");
    expect(quakeRadius(q)).toBeCloseTo(14.5, 5);
    expect(quakeColor(q, T0 + 3_600_000)[0]).toBe(239);
    expect(quakeColor(q, T0 + 5 * 24 * 3_600_000)[0]).toBe(234);
    expect(quakeLabel(q)).toBe("M4.6 · 12 km SSW of Somewhere, 35 km deep");
  });
});
