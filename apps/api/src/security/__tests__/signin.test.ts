/**
 * Plan 16 sign-in: OIDC access tokens, checked with bayt-al-hikma/auth against
 * a stand-in provider (its test issuer signs real RS256 tokens).
 */
import { createTokenVerifier, type Identity } from "bayt-al-hikma/auth";
import { createTestIssuer, type TestIssuer } from "bayt-al-hikma/auth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AuditEvent } from "../../audit/log.js";
import type { Queryable } from "../../db/client.js";
import { LIVE_TRACKS_PATH } from "../../realtime/gateway.js";
import { TrackHub } from "../../realtime/hub.js";
import { buildServer } from "../../server.js";
import { readableClassifications, type ViewerSettings } from "../roles.js";
import { authenticate, roleOf, SignInError, viewerFromIdentity } from "../signin.js";

const AUDIENCE = "idrisi-api";
const SETTINGS: ViewerSettings = { defaultRole: "analyst", devRoleSwitcher: false };
const identity = (roles: string[], username = "amira"): Identity => ({
  sub: "user-1",
  username,
  name: "Amira Haddad",
  email: null,
  roles,
  expiresAt: Date.now() + 60_000,
  claims: {},
});

let issuer: TestIssuer;
beforeAll(async () => {
  issuer = await createTestIssuer("http://oidc.test/realms/idrisi", AUDIENCE);
});

describe("roles from a token", () => {
  it("takes the highest al-Idrisi role and ignores others", () => {
    expect(roleOf(identity(["offline_access", "analyst", "operator"]))).toBe("operator");
    expect(roleOf(identity(["auditor", "admin"]))).toBe("admin");
    expect(roleOf(identity(["auditor"]))).toBe("auditor");
    expect(roleOf(identity(["uma_authorization"]))).toBeNull();
  });

  it("names the caller by username, made safe for the audit log", () => {
    expect(viewerFromIdentity(identity(["analyst"], "amira h"))).toEqual({
      actor: "amira_h",
      role: "analyst",
      readable: readableClassifications("analyst"),
    });
  });

  it("refuses a token with no al-Idrisi role (403)", () => {
    let error: SignInError | undefined;
    try {
      viewerFromIdentity(identity(["viewer"]));
    } catch (e) {
      error = e as SignInError;
    }
    expect(error).toBeInstanceOf(SignInError);
    expect(error?.code).toBe("no_role");
    expect(error?.status).toBe(403);
  });
});

describe("authenticate", () => {
  it("runs as the default role when sign-in is off", async () => {
    const viewer = await authenticate({}, {}, SETTINGS, null);
    expect(viewer.role).toBe("analyst");
  });

  it("reads a bearer token, or a socket's query token", async () => {
    const token = await issuer.token({ roles: ["operator"], username: "omar" });
    const verifier = issuer.verifier(AUDIENCE);
    const fromHeader = await authenticate(
      { authorization: `Bearer ${token}` },
      {},
      SETTINGS,
      verifier,
    );
    expect(fromHeader).toMatchObject({ role: "operator", actor: "omar" });
    const fromQuery = await authenticate({ queryToken: token }, {}, SETTINGS, verifier);
    expect(fromQuery).toMatchObject({ role: "operator", actor: "omar" });
  });

  it("ignores the dev role headers once sign-in is on", async () => {
    const token = await issuer.token({ roles: ["analyst"] });
    const viewer = await authenticate(
      { authorization: `Bearer ${token}` },
      { "x-idrisi-role": "admin" },
      { defaultRole: "analyst", devRoleSwitcher: true },
      issuer.verifier(AUDIENCE),
    );
    expect(viewer.role).toBe("analyst");
  });

  it.each([
    ["missing", async (): Promise<string | undefined> => undefined],
    [
      "expired",
      async (): Promise<string | undefined> => issuer.token({ roles: ["admin"], ttlSec: -60 }),
    ],
    [
      "invalid",
      async (): Promise<string | undefined> =>
        issuer.token({ roles: ["admin"], audience: "another-api" }),
    ],
    ["invalid", async (): Promise<string | undefined> => "not.a.token"],
  ] as const)("refuses a %s token (401)", async (code, make) => {
    const token = await make();
    const refused = authenticate(
      { authorization: token ? `Bearer ${token}` : undefined },
      {},
      SETTINGS,
      issuer.verifier(AUDIENCE),
    );
    await expect(refused).rejects.toMatchObject({ name: "SignInError", code, status: 401 });
  });

  it("refuses a token from another provider", async () => {
    const other = await createTestIssuer("http://evil.test/realms/idrisi", AUDIENCE);
    const token = await other.token({ roles: ["admin"] });
    await expect(
      authenticate({ authorization: `Bearer ${token}` }, {}, SETTINGS, issuer.verifier(AUDIENCE)),
    ).rejects.toMatchObject({ code: "invalid", status: 401 });
  });

  it("reports a provider whose keys can't be fetched as unavailable (503)", async () => {
    const token = await issuer.token({ roles: ["admin"] });
    const verifier = createTokenVerifier({
      issuer: issuer.issuer,
      audience: AUDIENCE,
      jwks: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    await expect(
      authenticate({ authorization: `Bearer ${token}` }, {}, SETTINGS, verifier),
    ).rejects.toMatchObject({ code: "unavailable", status: 503 });
  });
});

describe("the API with sign-in on", () => {
  const queries: unknown[][] = [];
  const audit: AuditEvent[] = [];
  const db = {
    async query(_text: string, values: unknown[] = []) {
      queries.push(values);
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Queryable;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let wsUrl = "";

  beforeAll(async () => {
    app = await buildServer({
      db,
      logLevel: false,
      tokens: issuer.verifier(AUDIENCE),
      audit: async (event) => {
        audit.push(event);
      },
      realtime: {
        hub: new TrackHub(),
        labels: { entities: async () => new Map(), geofences: async () => new Map() },
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    wsUrl = `ws://127.0.0.1:${address.port}${LIVE_TRACKS_PATH}`;
  });
  afterAll(async () => {
    await app?.close();
  });

  const list = (headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url: "/trpc/entities.list", headers });

  it("answers 401 without a token", async () => {
    const res = await list();
    expect(res.statusCode).toBe(401);
    expect(res.json().error.data.code).toBe("UNAUTHORIZED");
  });

  it("answers 403 for a token with no al-Idrisi role", async () => {
    const token = await issuer.token({ roles: ["offline_access"] });
    const res = await list({ authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(403);
  });

  it("serves a signed-in caller at their role's clearance", async () => {
    queries.length = 0;
    const token = await issuer.token({ roles: ["operator"] });
    const res = await list({ authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(200);
    expect(queries.flat()).toContainEqual(readableClassifications("operator"));
  });

  it("names the signed-in caller in the audit log", async () => {
    audit.length = 0;
    const token = await issuer.token({ roles: ["analyst"], username: "layla" });
    await app.inject({
      method: "POST",
      url: "/trpc/alerts.acknowledge",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: JSON.stringify({ id: "0b6a3c84-8f5e-4e0c-9a59-2f3b1d0e6c11" }),
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actor: "layla",
      role: "analyst",
      action: "alerts.acknowledge",
    });
  });

  const closeCode = (url: string) =>
    new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("close", (e) => resolve(e.code), { once: true });
      ws.addEventListener("error", () => {}, { once: true });
      setTimeout(() => reject(new Error("socket stayed open")), 5000);
    });

  it("closes a live-feed socket without a token (4401)", async () => {
    expect(await closeCode(wsUrl)).toBe(4401);
  });

  it("closes a live-feed socket whose token has no role (4403)", async () => {
    const token = await issuer.token({ roles: ["viewer"] });
    expect(await closeCode(`${wsUrl}?access_token=${token}`)).toBe(4403);
  });

  it("keeps a live-feed socket open with a good token", async () => {
    const token = await issuer.token({ roles: ["analyst"] });
    const ws = new WebSocket(`${wsUrl}?access_token=${token}`);
    const outcome = await new Promise<string>((resolve) => {
      ws.addEventListener("close", (e) => resolve(`closed ${e.code}`), { once: true });
      ws.addEventListener("open", () => setTimeout(() => resolve("open"), 300), { once: true });
    });
    ws.close();
    expect(outcome).toBe("open");
  });
});
