import { describe, expect, it } from "vitest";

import { bigIntToCell, cellToBigInt, latLngToCell } from "@idrisi/h3";

import { STATES_EMPTY, STATES_T0, T0 } from "../__fixtures__/states-nyc.js";
import {
  STATE_VECTOR_FIELDS,
  parseStateVector,
  parseStates,
  parseStatesResponse,
  toObservation,
} from "../state-vector.js";

const [airliner, heavy, onGround, blank, noPosition] = STATES_T0.states;

describe("parseStateVector", () => {
  it("names every field of a 17-field vector", () => {
    const result = parseStateVector(airliner);
    expect(result).toEqual({
      ok: true,
      state: {
        icao24: "a4b2c1",
        callsign: "DAL1234 ",
        origin_country: "United States",
        time_position: T0 - 1,
        last_contact: T0,
        longitude: -73.7781,
        latitude: 40.6413,
        baro_altitude: 1219.2,
        on_ground: false,
        velocity: 82.3,
        true_track: 41.5,
        vertical_rate: 6.2,
        sensors: null,
        geo_altitude: 1264.9,
        squawk: "3412",
        spi: false,
        position_source: 0,
        category: null,
      },
    });
  });

  it("reads the optional category and lower-cases icao24", () => {
    const result = parseStateVector(heavy);
    expect(result.ok && result.state.icao24).toBe("4b1805");
    expect(result.ok && result.state.category).toBe(6);
  });

  it("skips a vector without a position", () => {
    expect(parseStateVector(noPosition)).toEqual({ ok: false, reason: "no_position" });
  });

  it.each([
    ["not an array", "a4b2c1"],
    ["too short", ["deadbe", "BAD", "Nowhere"]],
    ["bad icao24", ["zzzzzz", null, "X", 1, 1, 0, 0, 0, false, 0, 0, 0, null, 0, null, false, 0]],
    [
      "string latitude",
      ["a4b2c1", null, "X", 1, 1, 0, "40", 0, false, 0, 0, 0, null, 0, null, false, 0],
    ],
    [
      "no last_contact",
      ["a4b2c1", null, "X", 1, null, 0, 0, 0, false, 0, 0, 0, null, 0, null, false, 0],
    ],
    [
      "on_ground not boolean",
      ["a4b2c1", null, "X", 1, 1, 0, 0, 0, 0, 0, 0, 0, null, 0, null, false, 0],
    ],
    [
      "latitude out of range",
      ["a4b2c1", null, "X", 1, 1, 0, 95, 0, false, 0, 0, 0, null, 0, null, false, 0],
    ],
  ])("rejects %s", (_label, raw) => {
    const result = parseStateVector(raw);
    expect(result.ok).toBe(false);
  });
});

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

describe("parseStates", () => {
  it("parses a response, counts skips and keeps the newest duplicate", () => {
    const parsed = parseStates(STATES_T0, 7);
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
    expect(parseStates(STATES_EMPTY, 7)).toEqual({
      observations: [],
      skipped: { malformed: 0, no_position: 0 },
      duplicates: 0,
    });
  });
});

describe("parseStatesResponse", () => {
  it("accepts the documented shape", () => {
    expect(parseStatesResponse(STATES_EMPTY)).toEqual(STATES_EMPTY);
  });

  it.each([null, [], { states: [] }, { time: "x", states: [] }, { time: 1, states: {} }])(
    "rejects %j",
    (body) => {
      expect(() => parseStatesResponse(body)).toThrow(TypeError);
    },
  );
});
