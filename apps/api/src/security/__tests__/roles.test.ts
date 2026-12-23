import { describe, expect, it } from "vitest";

import { readableClassifications, viewerFromHeaders } from "../roles.js";

describe("readableClassifications (no read up)", () => {
  it("gives each role its levels", () => {
    expect(readableClassifications("auditor")).toEqual(["UNCLASSIFIED"]);
    expect(readableClassifications("analyst")).toEqual(["UNCLASSIFIED", "CUI", "CONFIDENTIAL"]);
    expect(readableClassifications("operator")).toEqual([
      "UNCLASSIFIED",
      "CUI",
      "CONFIDENTIAL",
      "SECRET",
    ]);
    expect(readableClassifications("admin")).toContain("TOP_SECRET");
  });
});

describe("viewerFromHeaders", () => {
  const off = { defaultRole: "analyst", devRoleSwitcher: false } as const;
  const on = { ...off, devRoleSwitcher: true } as const;

  it("ignores the headers unless the dev switcher is on", () => {
    const v = viewerFromHeaders({ "x-idrisi-role": "admin", "x-idrisi-actor": "eve" }, off);
    expect(v.role).toBe("analyst");
    expect(v.actor).toBe("anonymous");
  });

  it("takes a known role and a tidy actor name when it is on", () => {
    const v = viewerFromHeaders({ "x-idrisi-role": "Operator", "x-idrisi-actor": "sam.k" }, on);
    expect(v).toMatchObject({ role: "operator", actor: "dev:sam.k" });
    expect(v.readable).toContain("SECRET");
  });

  it("falls back to the default role, and drops odd actor names", () => {
    const v = viewerFromHeaders({ "x-idrisi-role": "root", "x-idrisi-actor": "a b;c" }, on);
    expect(v).toMatchObject({ role: "analyst", actor: "dev" });
  });
});
