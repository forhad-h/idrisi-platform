import { describe, expect, it, vi } from "vitest";

import { builtInAuthorizer, cerbosAuthorizer, decisionTable } from "../authz.js";

function cerbosReply(allow: (kind: string, id: string, action: string) => boolean) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      resources: { actions: string[]; resource: { kind: string; id: string } }[];
    };
    const results = body.resources.map(({ actions, resource }) => ({
      resource,
      actions: Object.fromEntries(
        actions.map((a) => [
          a,
          allow(resource.kind, resource.id, a) ? "EFFECT_ALLOW" : "EFFECT_DENY",
        ]),
      ),
    }));
    return new Response(JSON.stringify({ results }), { status: 200 });
  });
}

describe("cerbosAuthorizer", () => {
  it("turns Cerbos decisions into readable codes and audit-log rights", async () => {
    const fetch = cerbosReply((kind, id) => kind === "classified" && id !== "TOP_SECRET");
    const authz = cerbosAuthorizer("http://cerbos:3592/", { fetch });
    expect(await authz.readable("operator")).toEqual([
      "UNCLASSIFIED",
      "CUI",
      "CONFIDENTIAL",
      "SECRET",
    ]);
    expect(await authz.canUseAuditLog("operator", "read")).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe("http://cerbos:3592/api/check/resources");
  });

  it("caches per role until the time runs out", async () => {
    let t = 0;
    const fetch = cerbosReply(() => true);
    const authz = cerbosAuthorizer("http://c", { fetch, ttlMs: 1000, now: () => t });
    await authz.readable("admin");
    await authz.canUseAuditLog("admin", "verify");
    expect(fetch).toHaveBeenCalledTimes(1);
    t = 1001;
    await authz.readable("admin");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("fails closed: an error from Cerbos is an error, not an allow", async () => {
    const down = cerbosAuthorizer("http://c", {
      fetch: vi.fn(async () => new Response("nope", { status: 503 })),
    });
    await expect(down.readable("admin")).rejects.toThrow(/503/);
    const gone = cerbosAuthorizer("http://c", {
      fetch: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    });
    await expect(gone.canUseAuditLog("admin", "read")).rejects.toThrow(/unreachable/);
  });
});

describe("builtInAuthorizer", () => {
  it("lets writers change geofences only at or below their clearance", async () => {
    const geofence = (classification: string) =>
      ({ kind: "geofence", action: "create", classification }) as const;
    expect(await builtInAuthorizer.canChange("analyst", geofence("CONFIDENTIAL"))).toBe(true);
    expect(await builtInAuthorizer.canChange("analyst", geofence("SECRET"))).toBe(false);
    expect(await builtInAuthorizer.canChange("operator", geofence("SECRET"))).toBe(true);
    expect(await builtInAuthorizer.canChange("auditor", geofence("UNCLASSIFIED"))).toBe(false);
    expect(
      await builtInAuthorizer.canChange("auditor", { kind: "alert", action: "acknowledge" }),
    ).toBe(false);
  });

  it("matches the policy in infra/cerbos/policies (reads)", async () => {
    const table = await decisionTable(builtInAuthorizer);
    const reads = Object.fromEntries(
      Object.entries(table).map(([role, d]) => [
        role,
        { readable: d.readable, read: d.read, verify: d.verify },
      ]),
    );
    expect(reads).toEqual({
      analyst: { readable: ["UNCLASSIFIED", "CUI", "CONFIDENTIAL"], read: false, verify: false },
      operator: {
        readable: ["UNCLASSIFIED", "CUI", "CONFIDENTIAL", "SECRET"],
        read: false,
        verify: false,
      },
      admin: {
        readable: ["UNCLASSIFIED", "CUI", "CONFIDENTIAL", "SECRET", "TOP_SECRET"],
        read: true,
        verify: true,
      },
      auditor: { readable: ["UNCLASSIFIED"], read: true, verify: true },
    });
  });
});
