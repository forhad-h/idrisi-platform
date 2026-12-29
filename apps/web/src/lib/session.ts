/**
 * The signed-in user's access token (Plan 16), for every call to the API.
 *
 * The sign-in gate (`components/SignInGate.tsx`) keeps it current; the tRPC
 * client sends it as `Authorization: Bearer`, and the live feed as
 * `?access_token=` (browsers can't set headers on a WebSocket). Without
 * sign-in the dev "view as" role goes instead, as before.
 */
import { getViewAs } from "./viewAs";

let token: string | null = null;

export function setAccessToken(value: string | null): void {
  token = value;
}

export function accessToken(): string | null {
  return token;
}

/** Headers for an API call: the access token, else the dev "view as" role. */
export function apiHeaders(): Record<string, string> {
  if (token) return { authorization: `Bearer ${token}` };
  const role = getViewAs();
  return role ? { "x-idrisi-role": role } : {};
}

/** The live feed's query string: the access token, else the dev "view as" role. */
export function liveQuery(): string {
  if (token) return `?access_token=${encodeURIComponent(token)}`;
  const role = getViewAs();
  return role ? `?role=${encodeURIComponent(role)}` : "";
}

/** al-Idrisi roles, most cleared first, as the API picks them (`apps/api/src/security/signin.ts`). */
const ROLE_PRIORITY = ["admin", "operator", "analyst", "auditor"] as const;
export type SignedInRole = (typeof ROLE_PRIORITY)[number];

function claimsOf(jwt: string): Record<string, unknown> | null {
  const part = jwt.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const claims: unknown = JSON.parse(json);
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The role the API will give this access token, for display only (the API
 * checks the token itself): the highest al-Idrisi role in Keycloak's
 * `realm_access.roles`, or a plain `roles` or `groups` claim.
 */
export function roleOfToken(jwt: string): SignedInRole | null {
  const claims = claimsOf(jwt);
  if (!claims) return null;
  const realm = (claims["realm_access"] as { roles?: unknown } | undefined)?.roles;
  const names = [realm, claims["roles"], claims["groups"]].flatMap((v) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [],
  );
  return ROLE_PRIORITY.find((role) => names.includes(role)) ?? null;
}
