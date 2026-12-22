import { describe, expect, it } from "vitest";

import { latLngToCell } from "bayt-al-hikma/h3";

import { entryToTrackPoint } from "../events.js";

const ENTITY = "11111111-1111-4111-8111-111111111111";

function entry(meta: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    event_id: "22222222-2222-4222-8222-222222222222",
    source: "opensky",
    external_id: "a4b2c1",
    asset_type: "aircraft",
    callsign: "DAL1234",
    ts: "2026-12-22T12:00:00Z",
    lat: 40.6413,
    lon: -73.7781,
    speed_mps: 82.3,
    heading_deg: 41.5,
    altitude_m: 1219.2,
    asset_metadata: meta,
    ...extra,
  });
}

describe("entryToTrackPoint", () => {
  it("maps a position event v1 to the API's TrackPoint", () => {
    const cell = latLngToCell(40.6413, -73.7781);
    expect(entryToTrackPoint(entry({ entity_id: ENTITY, h3_cell: cell }))).toEqual({
      entity_id: ENTITY,
      ts: "2026-12-22T12:00:00.000Z",
      geom: { type: "Point", coordinates: [-73.7781, 40.6413] },
      altitude_m: 1219.2,
      velocity_mps: 82.3,
      heading_deg: 41.5,
      accuracy_m: null,
      h3_cell: cell,
      source: "opensky",
    });
  });

  it.each([
    ["no entity id", entry({})],
    ["not JSON", "{"],
    ["not an event", JSON.stringify({ hello: 1 })],
    ["a bad latitude", entry({ entity_id: ENTITY }, { lat: 123 })],
    ["nothing", undefined],
  ])("skips %s", (_, json) => {
    expect(entryToTrackPoint(json)).toBeNull();
  });

  it("drops an invalid H3 cell but keeps the point", () => {
    expect(entryToTrackPoint(entry({ entity_id: ENTITY, h3_cell: "nope" }))?.h3_cell).toBeNull();
  });
});
