import { describe, expect, it } from "vitest";

import { bigIntToCell, cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";
import { STATE_VECTOR_FIELDS, parseStateVector } from "bayt-al-hikma/opensky";

import { STATES_EMPTY, STATES_T0, T0 } from "../__fixtures__/states-nyc.js";
import { parseObservations, toObservation } from "../observation.js";

const [airliner, heavy, onGround, blank] = STATES_T0.states;

describe("toObservation (state vector → entities + tracks row)", () => {
  it("maps an airborne state to the row values", () => {
    const parsed = parseStateVector(airliner);
    if (!parsed.ok) throw new Error("fixture should parse");
    const o = toObservation(parsed.state, 7);
    expect(o).toMatchObject({
      externalId: "a4b2c1",
      callsign: "DAL1234",
      metadata: { origin_country: "United States" },
      ts: new Date((T0 - 1) * 1000),
      lat: 40.6413,
      lon: -73.7781,
      altitudeM: 1219.2,
      velocityMps: 82.3,
      headingDeg: 41.5,
      accuracyM: null,
    });
    expect(o.h3Cell).toBe(cellToBigInt(latLngToCell(40.6413, -73.7781, 7)));
    expect(bigIntToCell(o.h3Cell)).toBe(latLngToCell(40.6413, -73.7781));
    // The raw payload keeps every field by name, untrimmed.
    expect(Object.keys(o.raw)).toEqual(STATE_VECTOR_FIELDS.filter((f) => f !== "category"));
    expect(o.raw["callsign"]).toBe("DAL1234 ");
  });

  it("keeps the category in metadata and raw_payload when present", () => {
    const parsed = parseStateVector(heavy);
    if (!parsed.ok) throw new Error("fixture should parse");
    const o = toObservation(parsed.state, 7);
    expect(o.metadata).toEqual({ origin_country: "Switzerland", category: 6 });
    expect(o.raw["category"]).toBe(6);
  });

  it("falls back to geo_altitude and a null callsign", () => {
    const parsed = parseStateVector(onGround);
    if (!parsed.ok) throw new Error("fixture should parse");
    const o = toObservation(parsed.state, 7);
    expect(o.callsign).toBeNull();
    expect(o.altitudeM).toBe(12.5);
    expect(o.raw["on_ground"]).toBe(true);
  });

  it("turns a padding-only callsign into null and keeps nulls", () => {
    const parsed = parseStateVector(blank);
    if (!parsed.ok) throw new Error("fixture should parse");
    const o = toObservation(parsed.state, 7);
    expect(o.callsign).toBeNull();
    expect(o.altitudeM).toBeNull();
    expect(o.velocityMps).toBeNull();
    expect(o.headingDeg).toBeNull();
  });

  it("uses last_contact when time_position is missing", () => {
    const raw: unknown[] = [...(airliner ?? [])];
    raw[3] = null;
    const parsed = parseStateVector(raw);
    if (!parsed.ok) throw new Error("should parse");
    expect(toObservation(parsed.state, 7).ts).toEqual(new Date(T0 * 1000));
  });

  it("indexes at the configured resolution", () => {
    const parsed = parseStateVector(airliner);
    if (!parsed.ok) throw new Error("fixture should parse");
    expect(toObservation(parsed.state, 9).h3Cell).toBe(
      cellToBigInt(latLngToCell(40.6413, -73.7781, 9)),
    );
  });
});

describe("parseObservations", () => {
  it("parses a response, counts skips and keeps the newest duplicate", () => {
    const parsed = parseObservations(STATES_T0, 7);
    expect(parsed.observations.map((o) => o.externalId).sort()).toEqual([
      "4b1805",
      "a00001",
      "a1b2c3",
      "a4b2c1",
    ]);
    expect(parsed.skipped).toEqual({ malformed: 2, no_position: 1 });
    expect(parsed.duplicates).toBe(1);
    expect(parsed.observations.find((o) => o.externalId === "a4b2c1")?.lat).toBe(40.6413);
  });

  it("handles an empty box", () => {
    expect(parseObservations(STATES_EMPTY, 7)).toEqual({
      observations: [],
      skipped: { malformed: 0, no_position: 0 },
      duplicates: 0,
    });
  });
});
