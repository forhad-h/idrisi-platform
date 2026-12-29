import { SignInCallback } from "../../../components/SignInCallback";
import { mapConfigFromEnv } from "../../../lib/config";

// The provider's settings are read on every request, like the map's (lib/config.ts).
export const dynamic = "force-dynamic";

export default function Callback() {
  return <SignInCallback oidc={mapConfigFromEnv(process.env).oidc} />;
}
