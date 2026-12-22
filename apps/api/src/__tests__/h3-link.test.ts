import { describe, expect, it } from "vitest";

import { DEFAULT_RESOLUTION, cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";

// Proves this app resolves the shared bayt-al-hikma/h3 entry point, both
// for `tsc` (typecheck) and at runtime (this test).
describe("bayt-al-hikma/h3 link", () => {
  it("indexes a point with the shared helper", () => {
    const cell = latLngToCell(40.7128, -74.006);
    expect(DEFAULT_RESOLUTION).toBe(7);
    expect(cell).toBe("872a1072cffffff");
    expect(typeof cellToBigInt(cell)).toBe("bigint");
  });
});
