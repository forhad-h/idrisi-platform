import { describe, expect, it } from "vitest";

import { frameStats, positionAt, syntheticFleet } from "../bench";

describe("syntheticFleet", () => {
  it("draws the same fleet every time, around the centre", () => {
    const a = syntheticFleet(1000);
    expect(syntheticFleet(1000)).toEqual(a);
    expect(a).toHaveLength(1000);
    for (const x of a) {
      expect(Math.abs(x.lon + 73.95)).toBeLessThanOrEqual(12);
      expect(Math.abs(x.lat - 40.7)).toBeLessThanOrEqual(7.2);
    }
  });

  it("moves each aircraft along its heading", () => {
    const [east] = syntheticFleet(1).map((x) => ({ ...x, headingDeg: 90, speedDegPerS: 0.01 }));
    const [lon, lat] = positionAt(east!, 10);
    expect(lon - east!.lon).toBeCloseTo(0.1);
    expect(lat - east!.lat).toBeCloseTo(0);
  });
});

describe("frameStats", () => {
  it("turns frame gaps into fps and percentiles", () => {
    const gaps = [...Array(95).fill(16), ...Array(5).fill(50)];
    expect(frameStats(gaps)).toEqual({ frames: 100, fps: 56.5, p50Ms: 16, p95Ms: 50, worstMs: 50 });
    expect(frameStats([]).fps).toBe(0);
  });
});
