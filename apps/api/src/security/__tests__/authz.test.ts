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

describe("cerbosAuthorizer with several PDPs (failover)", () => {
  const healthy = cerbosReply((kind, id) => kind === "classified" && id === "UNCLASSIFIED");
  /** Answers like Cerbos at `up` hosts; anything else is unreachable or answers `status`. */
  function cluster(up: Set<string>, status?: number) {
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (!up.has(url.host)) {
        if (status) return new Response("", { status });
        throw new TypeError("fetch failed: ECONNREFUSED");
      }
      if (url.pathname === "/_cerbos/health") return new Response("{}", { status: 200 });
      return healthy(input, init);
    });
  }
  const URLS = "primary=http://cerbos-a:3592,standby=http://cerbos-b:3592";
  const options = { healthIntervalMs: 60_000 };

  it("uses the first PDP while it answers", async () => {
    const fetch = cluster(new Set(["cerbos-a:3592", "cerbos-b:3592"]));
    const authz = cerbosAuthorizer(URLS, { ...options, fetch });
    try {
      expect(await authz.readable("analyst")).toEqual(["UNCLASSIFIED"]);
      const checks = fetch.mock.calls.filter(([u]) => String(u).endsWith("/check/resources"));
      expect(checks.map(([u]) => new URL(String(u)).host)).toEqual(["cerbos-a:3592"]);
    } finally {
      authz.close?.();
    }
  });

  it.each([
    ["unreachable", undefined],
    ["answering 503", 503],
  ])("moves on at once when the first is %s, and stays there", async (_what, status) => {
    const switches: string[] = [];
    const fetch = cluster(new Set(["cerbos-b:3592"]), status);
    const authz = cerbosAuthorizer(URLS, {
      ...options,
      fetch,
      onSwitch: (e) => switches.push(`${e.from?.name}->${e.to.name}`),
    });
    try {
      expect(await authz.readable("analyst")).toEqual(["UNCLASSIFIED"]);
      expect(await authz.canChange("analyst", { kind: "rule", action: "create" })).toBe(false);
      const hosts = fetch.mock.calls
        .filter(([u]) => String(u).endsWith("/check/resources"))
        .map(([u]) => new URL(String(u)).host);
      // The second call skips the PDP already marked down.
      expect(hosts).toEqual(["cerbos-a:3592", "cerbos-b:3592", "cerbos-b:3592"]);
      expect(switches).toEqual(["primary->standby"]);
    } finally {
      authz.close?.();
    }
  });

  it("doesn't fail over on its own bad request (4xx)", async () => {
    const fetch = cluster(new Set(["cerbos-b:3592"]), 400);
    const authz = cerbosAuthorizer(URLS, { ...options, fetch });
    try {
      await expect(authz.readable("analyst")).rejects.toThrow(/answered 400/);
    } finally {
      authz.close?.();
    }
  });

  it("fails closed when no PDP answers", async () => {
    const authz = cerbosAuthorizer(URLS, { ...options, fetch: cluster(new Set()) });
    try {
      await expect(authz.readable("admin")).rejects.toMatchObject({ name: "AuthorizerError" });
    } finally {
      authz.close?.();
    }
  });
});
