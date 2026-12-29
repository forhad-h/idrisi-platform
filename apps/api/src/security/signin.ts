/**
 * Sign-in for the API (Plan 16, part 2): OIDC access tokens.
 *
 * With `OIDC_ISSUER` set, every tRPC call and every live-feed socket needs an
 * access token from that provider (Keycloak, Auth0, Entra ID, Cognito...),
 * checked with `bayt-al-hikma/auth`: signature against the issuer's published
 * keys, issuer, audience (`OIDC_AUDIENCE`) and expiry. The caller's role is the
 * highest al-Idrisi role the token carries, and the audit log records their
 * username. The dev role switcher can't be on at the same time.
 *
 * Without `OIDC_ISSUER`, requests run as the configured default role, as
 * before (`roles.ts`).
 */
import {
  AuthError,
  bearerToken,
  type AuthErrorCode,
  type Identity,
  type TokenVerifier,
} from "bayt-al-hikma/auth";

import {
  viewerFor,
  viewerFromHeaders,
  type Role,
  type Viewer,
  type ViewerSettings,
} from "./roles.js";

/** Most cleared first: a caller holding several al-Idrisi roles gets the highest. */
export const ROLE_PRIORITY: readonly Role[] = ["admin", "operator", "analyst", "auditor"];

/** Why a caller was refused. `no_role`: a valid token with no al-Idrisi role. */
export type SignInErrorCode = AuthErrorCode | "no_role";

export class SignInError extends Error {
  override readonly name = "SignInError";
  constructor(
    readonly code: SignInErrorCode,
    message: string,
  ) {
    super(message);
  }

  /** The HTTP status for this refusal. */
  get status(): 401 | 403 | 503 {
    return this.code === "no_role" ? 403 : this.code === "unavailable" ? 503 : 401;
  }
}

/** The al-Idrisi role of a signed-in caller, or null when the token carries none. */
export function roleOf(identity: Pick<Identity, "roles">): Role | null {
  return ROLE_PRIORITY.find((role) => identity.roles.includes(role)) ?? null;
}

const ACTOR_UNSAFE = /[^\w.@-]/g;

/** The viewer for a signed-in caller; their username (trimmed to 64) names them in the audit log. */
export function viewerFromIdentity(identity: Identity): Viewer {
  const role = roleOf(identity);
  if (!role) {
    throw new SignInError("no_role", `${identity.username} has no al-Idrisi role`);
  }
  const actor = (identity.username || identity.sub).replace(ACTOR_UNSAFE, "_").slice(0, 64);
  return viewerFor(role, actor);
}

/** Where a request's access token is: the Authorization header, or (sockets) a query value. */
export interface Credentials {
  readonly authorization?: string | undefined;
  /** For WebSockets, which browsers can't give headers: `?access_token=`. */
  readonly queryToken?: string | undefined;
}

/**
 * The viewer for one request: from its access token when `verifier` is set,
 * otherwise from the default role (or the dev headers). Rejects with a
 * SignInError when sign-in is on and the token is missing, invalid, expired or
 * has no role, or the provider's keys can't be fetched.
 */
export async function authenticate(
  credentials: Credentials,
  devHeaders: Readonly<Record<string, string | string[] | undefined>>,
  settings: ViewerSettings,
  verifier: TokenVerifier | null,
): Promise<Viewer> {
  if (!verifier) return viewerFromHeaders(devHeaders, settings);
  const token = bearerToken(credentials.authorization) ?? (credentials.queryToken?.trim() || null);
  try {
    return viewerFromIdentity(await verifier.verify(token));
  } catch (error) {
    if (error instanceof SignInError) throw error;
    if (error instanceof AuthError) throw new SignInError(error.code, error.message);
    throw new SignInError("unavailable", (error as Error).message);
  }
}
