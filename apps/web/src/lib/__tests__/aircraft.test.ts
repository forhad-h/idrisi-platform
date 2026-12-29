import { describe, expect, it } from "vitest";

import {
  MAX_DEAD_RECKON_SECONDS,
  applyPoints,
  drawPosition,
  fromEntity,
  infoOf,
  legendAltitude,
  pruneStale,
  type Aircraft,
  type AircraftInfo,
} from "../aircraft";
import { entity, point } from "./fixtures";

const T0 = "2026-12-22T12:00:00.000Z";
const T1 = "2026-12-22T12:00:30.000Z";

describe("fromEntity", () => {
  it("joins the entity's details with its newest point", () => {
    const a = fromEntity(entity("a", point("a", T0, -73.9, 40.7)));
    expect(a).toMatchObject({
      id: "a",
      icao24: "icao-a",
      callsign: "DAL123",
      country: "United States",
      lon: -73.9,
      lat: 40.7,
      ts: Date.parse(T0),
      altitudeM: 3000,
    });
  });

  it("is null for an entity without points", () => {
    expect(fromEntity(entity("a", null))).toBeNull();
  });

  it("treats a missing or blank country as unknown", () => {
    expect(infoOf({ ...entity("a", null), metadata: {} }).country).toBeNull();
    expect(infoOf({ ...entity("a", null), metadata: { origin_country: "" } }).country).toBeNull();
  });
});

describe("applyPoints", () => {
  it("keeps the newest point per aircraft and ignores older ones", () => {
    const aircraft = new Map<string, Aircraft>();
    const info = new Map<string, AircraftInfo>([["a", infoOf(entity("a", null))]]);
    expect(applyPoints(aircraft, info, [point("a", T1, -73.8)])).toEqual({
      changed: 1,
      unknown: 0,
    });
    // An older point arriving later (stored by a later fetch) changes nothing.
    expect(applyPoints(aircraft, info, [point("a", T0, -74.0)])).toEqual({
      changed: 0,
      unknown: 0,
    });
    expect(aircraft.get("a")).toMatchObject({ lon: -73.8, callsign: "DAL123" });
  });

  it("adds aircraft it has no details for and counts them", () => {
    const aircraft = new Map<string, Aircraft>();
    expect(applyPoints(aircraft, new Map(), [point("b", T0)])).toEqual({ changed: 1, unknown: 1 });
    expect(aircraft.get("b")).toMatchObject({ callsign: null, icao24: null });
  });
});

describe("pruneStale", () => {
  it("removes aircraft older than the limit", () => {
    const aircraft = new Map<string, Aircraft>();
    applyPoints(aircraft, new Map(), [point("old", T0), point("new", T1)]);
    expect(pruneStale(aircraft, Date.parse(T1) + 10_000, 20_000)).toBe(1);
    expect([...aircraft.keys()]).toEqual(["new"]);
  });
});

describe("drawPosition", () => {
  const a = fromEntity(entity("a", point("a", T0, 0, 0, { heading_deg: 90, velocity_mps: 100 })))!;

  it("moves the aircraft along its heading since its report", () => {
    const [lon, lat] = drawPosition(a, Date.parse(T0) + 10_000);
    // 1,000 m east at the equator is about 0.009°.
    expect(lon).toBeCloseTo(0.00899, 4);
    expect(lat).toBeCloseTo(0, 6);
  });

  it("stops after the dead-reckoning limit", () => {
    const capped = drawPosition(a, Date.parse(T0) + MAX_DEAD_RECKON_SECONDS * 1000);
    expect(drawPosition(a, Date.parse(T0) + 3_600_000)).toEqual(capped);
  });

  it("leaves an aircraft without speed where it reported", () => {
    const still = { ...a, speedMps: null };
    expect(drawPosition(still, Date.parse(T0) + 10_000)).toEqual([0, 0]);
  });
});

describe("legendAltitude", () => {
  it("rounds a band's edge to thousands of feet", () => {
    expect(legendAltitude(3000)).toBe("≈10,000 ft+");
    expect(legendAltitude(9000)).toBe("≈30,000 ft+");
    expect(legendAltitude(12000)).toBe("≈39,000 ft+");
  });
});
