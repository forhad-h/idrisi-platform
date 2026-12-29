"use client";

/** Plan 16: where the OIDC provider sends the browser back after sign-in. */
import { useEffect, useState } from "react";

import type { OidcConfig } from "../lib/config";
import { userManager } from "../lib/signin";

export function SignInCallback({ oidc }: { oidc: OidcConfig | null }) {
  const [error, setError] = useState<string | null>(oidc ? null : "Sign-in isn't set up.");
  useEffect(() => {
    if (!oidc) return;
    userManager(oidc)
      .signinRedirectCallback()
      .then(
        () => window.location.replace("/"),
        (e: Error) => setError(e.message),
      );
  }, [oidc]);
  if (!error) return <div className="loading">Signing in…</div>;
  return (
    <main className="signin" aria-label="Sign-in failed">
      <h1>Sign-in didn&apos;t finish</h1>
      <p className="signin-error" role="alert">
        {error}
      </p>
      <a href="/">Back to the map</a>
    </main>
  );
}
