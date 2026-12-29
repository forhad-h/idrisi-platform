/**
 * Browser sign-in against the OIDC provider (Plan 16): authorization code
 * with PKCE through `oidc-client-ts`, the standard flow for a browser app
 * that calls an API itself. The provider (Keycloak in development) shows its
 * own sign-in page; tokens stay in this tab's session storage and are renewed
 * with the refresh token before they expire.
 */
import { UserManager, WebStorageStateStore } from "oidc-client-ts";

import type { OidcConfig } from "./config";

export const CALLBACK_PATH = "/auth/callback";

let manager: { key: string; um: UserManager } | null = null;

/** One UserManager per provider and client for the tab. */
export function userManager(oidc: OidcConfig): UserManager {
  const key = `${oidc.issuer}|${oidc.clientId}`;
  if (manager?.key === key) return manager.um;
  const origin = window.location.origin;
  const um = new UserManager({
    authority: oidc.issuer,
    client_id: oidc.clientId,
    redirect_uri: `${origin}${CALLBACK_PATH}`,
    post_logout_redirect_uri: `${origin}/`,
    response_type: "code",
    scope: "openid profile",
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true,
  });
  manager = { key, um };
  return um;
}
