import { describe, expect, it } from "vitest";

import { DEFAULT_RESOLUTION, cellToBigInt, latLngToCell } from "@idrisi/h3";

// Plan 01: proves this app resolves the @idrisi/h3 workspace package, both
// for `tsc` (typecheck) and at runtime (this test).
describe("@idrisi/h3 workspace link", () => {
  it("indexes a point with the shared helper", () => {
    const cell = latLngToCell(40.7128, -74.006);
    expect(DEFAULT_RESOLUTION).toBe(7);
    expect(cell).toBe("872a1072cffffff");
    expect(typeof cellToBigInt(cell)).toBe("bigint");
  });
});
