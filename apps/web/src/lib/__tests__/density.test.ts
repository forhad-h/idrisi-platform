import { describe, expect, it } from "vitest";

import { DENSITY_MODES, densityLayer, isDensityMode, quakeWeight } from "../density";

const points = [
  { lon: -73.9, lat: 40.7 },
  { lon: -74.0, lat: 40.8 },
];
const base = {
  id: "aircraft",
  data: points,
  getPosition: (p: { lon: number; lat: number }) => [p.lon, p.lat] as [number, number],
  hexRadiusM: 5000,
};

describe("density modes", () => {
  it("accepts only the three modes", () => {
    expect(DENSITY_MODES).toEqual(["points", "heatmap", "hexagons"]);
    expect(isDensityMode("hexagons")).toBe(true);
    expect(isDensityMode("contours")).toBe(false);
  });

  it("builds a distinct deck.gl layer per mode", () => {
    const heat = densityLayer({ ...base, mode: "heatmap" });
    const hex = densityLayer({ ...base, mode: "hexagons" });
    expect(heat.id).toBe("aircraft-heatmap");
    expect(heat.constructor.name).toBe("HeatmapLayer");
    expect(hex.id).toBe("aircraft-hexagons");
    expect(hex.constructor.name).toBe("HexagonLayer");
    expect((hex.props as unknown as { radius: number }).radius).toBe(5000);
  });
});

describe("quakeWeight", () => {
  it("grows linearly with magnitude, between 1 and 8", () => {
    expect(quakeWeight(null)).toBe(1);
    expect(quakeWeight(1.2)).toBe(1);
    expect(quakeWeight(2)).toBe(1);
    expect(quakeWeight(6)).toBe(5);
    expect(quakeWeight(9.5)).toBe(8);
  });
});
