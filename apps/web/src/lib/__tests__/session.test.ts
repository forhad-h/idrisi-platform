import { afterEach, describe, expect, it } from "vitest";

import { apiHeaders, liveQuery, roleOfToken, setAccessToken } from "../session";

const b64url = (o: object) =>
  btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (claims: object) => `${b64url({ alg: "RS256" })}.${b64url(claims)}.sig`;

afterEach(() => setAccessToken(null));

describe("session", () => {
  it("sends the access token as a bearer header and the socket's query", () => {
    setAccessToken("abc.def.ghi");
    expect(apiHeaders()).toEqual({ authorization: "Bearer abc.def.ghi" });
    expect(liveQuery()).toBe("?access_token=abc.def.ghi");
  });

  it("sends nothing without a token or a dev role", () => {
    expect(apiHeaders()).toEqual({});
    expect(liveQuery()).toBe("");
  });

  it("reads the role the API will give a token", () => {
    expect(roleOfToken(jwt({ realm_access: { roles: ["offline_access", "analyst"] } }))).toBe(
      "analyst",
    );
    expect(roleOfToken(jwt({ realm_access: { roles: ["analyst", "admin"] } }))).toBe("admin");
    expect(roleOfToken(jwt({ groups: ["auditor"] }))).toBe("auditor");
    expect(roleOfToken(jwt({ realm_access: { roles: ["uma_authorization"] } }))).toBeNull();
    expect(roleOfToken("not-a-jwt")).toBeNull();
  });
});
