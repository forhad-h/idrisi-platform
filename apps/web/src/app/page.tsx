import { MapLoader } from "../components/MapLoader";
import { mapConfigFromEnv } from "../lib/config";

// Read the settings on every request, not at build time (see lib/config.ts).
export const dynamic = "force-dynamic";

export default function Home() {
  return <MapLoader config={mapConfigFromEnv(process.env)} />;
}
