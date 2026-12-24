import { describe, expect, it } from "vitest";

import { ICON_LIMIT, aircraftLayer, fillAircraftBuffers } from "../aircraftLayer";

const fill = (n: number) =>
  fillAircraftBuffers(n, (i, out) => {
    out.lon = -73 - i;
    out.lat = 40 + i;
    out.headingDeg = 90;
    out.color = [10, 20, 30, 255];
    out.highlighted = i === 1;
  });

describe("fillAircraftBuffers", () => {
  it("packs positions, angles, colours and sizes per aircraft", () => {
    const b = fill(2);
    expect(Array.from(b.positions)).toEqual([-73, 40, -74, 41]);
    expect(Array.from(b.angles)).toEqual([-90, -90]);
    expect(Array.from(b.colors)).toEqual([10, 20, 30, 255, 10, 20, 30, 255]);
    expect(Array.from(b.sizes)).toEqual([22, 32]);
  });

  it("sizes dots, not icons, above the icon limit", () => {
    const b = fill(ICON_LIMIT + 1);
    expect(b.sizes[0]).toBe(2.5);
    expect(b.sizes[1]).toBe(6);
  });
});

describe("aircraftLayer", () => {
  it("draws icons up to the limit and dots above it", () => {
    expect(aircraftLayer(fill(10)).constructor.name).toBe("IconLayer");
    expect(aircraftLayer(fill(ICON_LIMIT)).constructor.name).toBe("IconLayer");
    expect(aircraftLayer(fill(ICON_LIMIT + 1)).constructor.name).toBe("ScatterplotLayer");
    expect(aircraftLayer(fill(10)).id).toBe("aircraft");
  });
});
