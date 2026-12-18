import { describe, expect, it } from "vitest";

// Plan 00: proves the TypeScript + Vitest toolchain is wired end to end.
describe("toolchain smoke test", () => {
  it("runs a test", () => {
    expect(1 + 1).toBe(2);
  });
});
