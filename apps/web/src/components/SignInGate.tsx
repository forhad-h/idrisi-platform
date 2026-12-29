"use client";

/**
 * Plan 16: with an OIDC provider configured, the map shows only after
 * sign-in. Until then a sign-in screen sends the browser to the provider
 * (Keycloak in development); its access token then goes with every API call
 * (`lib/session.ts`) and is renewed in the background. An expired or
 * refused sign-in brings the screen back.
 */
import type { User } from "oidc-client-ts";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import type { OidcConfig } from "../lib/config";
import { roleOfToken, setAccessToken, type SignedInRole } from "../lib/session";
import { userManager } from "../lib/signin";

export interface Account {
  readonly name: string;
  readonly role: SignedInRole | null;
  signOut(): void;
}

type State =
  | { readonly kind: "checking" }
  | { readonly kind: "signed-out"; readonly error?: string }
  | { readonly kind: "signed-in"; readonly user: User };

function nameOf(user: User): string {
  const p = user.profile;
  return p.name || p.preferred_username || p.email || p.sub;
}

export function SignInGate({
  oidc,
  children,
}: {
  oidc: OidcConfig;
  children: (account: Account) => ReactNode;
}) {
  const [state, setState] = useState<State>({ kind: "checking" });

  useEffect(() => {
    const um = userManager(oidc);
    const show = (user: User | null) => {
      if (user && !user.expired) {
        setAccessToken(user.access_token);
        setState({ kind: "signed-in", user });
      } else {
        setAccessToken(null);
        setState({ kind: "signed-out" });
      }
    };
    const expired = () => show(null);
    const renewFailed = (error: Error) => {
      setAccessToken(null);
      setState({ kind: "signed-out", error: `Your session ended: ${error.message}` });
    };
    um.events.addUserLoaded(show);
    um.events.addAccessTokenExpired(expired);
    um.events.addSilentRenewError(renewFailed);
    um.getUser().then(show, () => show(null));
    return () => {
      um.events.removeUserLoaded(show);
      um.events.removeAccessTokenExpired(expired);
      um.events.removeSilentRenewError(renewFailed);
    };
  }, [oidc]);

  const signIn = useCallback(() => {
    void userManager(oidc)
      .signinRedirect()
      .catch((error: Error) => {
        setState({ kind: "signed-out", error: `Sign-in service unreachable: ${error.message}` });
      });
  }, [oidc]);

  const signOut = useCallback(() => {
    const um = userManager(oidc);
    setAccessToken(null);
    void um
      .signoutRedirect()
      .catch(() => um.removeUser().then(() => setState({ kind: "signed-out" })));
  }, [oidc]);

  if (state.kind === "checking") return <div className="loading">Checking sign-in…</div>;
  if (state.kind === "signed-out") {
    return (
      <main className="signin" aria-label="Sign in">
        <h1>al-Idrisi</h1>
        <p className="muted">Sign in to see the live map.</p>
        {state.error && (
          <p className="signin-error" role="alert">
            {state.error}
          </p>
        )}
        <button type="button" onClick={signIn}>
          Sign in
        </button>
      </main>
    );
  }
  return (
    <>
      {children({
        name: nameOf(state.user),
        role: roleOfToken(state.user.access_token),
        signOut,
      })}
    </>
  );
}
