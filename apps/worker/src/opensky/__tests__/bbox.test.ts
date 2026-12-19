import { describe, expect, it } from "vitest";

import { bboxAreaSqDeg, creditsPerRequest, parseBbox } from "../bbox.js";

describe("parseBbox", () => {
  it("parses lamin,lomin,lamax,lomax", () => {
    expect(parseBbox("40.4,-74.3,41.0,-73.6")).toEqual({
      lamin: 40.4,
      lomin: -74.3,
      lamax: 41,
      lomax: -73.6,
    });
    expect(parseBbox(" 1 , 2 , 3 , 4 ")).toEqual({ lamin: 1, lomin: 2, lamax: 3, lomax: 4 });
  });

  it.each([
    ["", /expected/],
    ["1,2,3", /expected/],
    ["1,2,3,4,5", /expected/],
    ["a,2,3,4", /lamin/],
    ["91,2,92,4", /lamin/],
    ["1,-181,3,4", /lomin/],
    ["3,2,1,4", /lamin must be below lamax/],
    ["1,4,3,2", /lomin must be below lomax/],
  ])("rejects %j", (text, message) => {
    expect(() => parseBbox(text)).toThrow(message);
  });
});

describe("OpenSky credit cost", () => {
  it("prices the NYC box at 1 credit", () => {
    const nyc = parseBbox("40.4,-74.3,41.0,-73.6");
    expect(bboxAreaSqDeg(nyc)).toBeCloseTo(0.42);
    expect(creditsPerRequest(nyc)).toBe(1);
  });

  it.each([
    ["0,0,5,5", 1],
    ["0,0,5,10", 2],
    ["0,0,20,20", 3],
    ["-90,-180,90,180", 4],
  ])("prices %s at %i", (box, credits) => {
    expect(creditsPerRequest(parseBbox(box))).toBe(credits);
  });
});
