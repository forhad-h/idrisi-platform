import { describe, expect, it } from "vitest";

import type { GeofenceSummary } from "@idrisi/shared";

import type { Aircraft } from "../aircraft";
import { countInside, polygonFromCorners } from "../geofences";

describe("polygonFromCorners", () => {
  it("closes the ring", () => {
    expect(
      polygonFromCorners([
        [-74, 40.6],
        [-73.9, 40.6],
        [-73.9, 40.7],
      ]),
    ).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [-74, 40.6],
          [-73.9, 40.6],
          [-73.9, 40.7],
          [-74, 40.6],
        ],
      ],
    });
  });

  it("needs three corners", () => {
    expect(() => polygonFromCorners([[-74, 40.6]])).toThrow(/3 corners/);
  });
});

describe("countInside", () => {
  it("counts the aircraft inside each geofence", () => {
    const g = {
      id: "g1",
      geom: polygonFromCorners([
        [-74, 40.6],
        [-73.9, 40.6],
        [-73.9, 40.7],
        [-74, 40.7],
      ]),
    } as GeofenceSummary;
    const at = (lon: number, lat: number) => ({ lon, lat }) as Aircraft;
    expect(
      countInside([g], [at(-73.95, 40.65), at(-73.8, 40.65), at(-73.99, 40.69)]).get("g1"),
    ).toBe(2);
  });
});
