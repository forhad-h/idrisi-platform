/**
 * The map's settings. The server page reads them from the environment on each
 * request and hands them to the browser as props, so one build serves any
 * API address (NEXT_PUBLIC_* values would otherwise be fixed at build time).
 * Every variable is listed in `apps/web/.env.example`.
 */
/** Plan 16: the OIDC provider the map signs in with. */
export interface OidcConfig {
  /** `NEXT_PUBLIC_OIDC_ISSUER`, e.g. http://localhost:8080/realms/idrisi. */
  readonly issuer: string;
  /** `NEXT_PUBLIC_OIDC_CLIENT_ID` (default idrisi-web). */
  readonly clientId: string;
}

export interface MapConfig {
  /** Base URL of the idrisi API, as the browser reaches it. */
  readonly apiUrl: string;
  /**
   * WebSocket base of the API's live feed (Plan 08). `NEXT_PUBLIC_WS_URL`,
   * or the API URL with ws(s)://. Null (`off`): poll only.
   */
  readonly wsUrl: string | null;
  /** A MapLibre style URL. If it can't load, the map falls back to a plain background. */
  readonly styleUrl: string;
  /** Initial view, `[longitude, latitude]`. */
  readonly center: readonly [number, number];
  readonly zoom: number;
  /** How often to ask the API for new track points while the live feed is down. */
  readonly pollMs: number;
  /** Aircraft whose newest point is older than this leave the map. */
  readonly maxAgeMs: number;
  /**
   * Browser telemetry (Plan 07): the OTel Collector's OTLP/HTTP base URL as
   * the browser reaches it, or null (`NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT`
   * unset or `off`) to send nothing.
   */
  readonly otlpEndpoint: string | null;
  readonly otelServiceName: string;
  /** Plan 16: show the dev-only "view as" role picker (`NEXT_PUBLIC_ENABLE_ROLE_SWITCHER`). Never with sign-in. */
  readonly roleSwitcher: boolean;
  /** Plan 16: sign in with this OIDC provider first. Null: no sign-in. */
  readonly oidc: OidcConfig | null;
}

export const DEFAULT_MAP_CONFIG: MapConfig = {
  apiUrl: "http://localhost:4000",
  wsUrl: "ws://localhost:4000",
  // OpenFreeMap: free, no key. The MapLibre demo style shows only country
  // outlines, which is close to blank over a city.
  styleUrl: "https://tiles.openfreemap.org/styles/liberty",
  center: [-73.95, 40.7],
  zoom: 9,
  pollMs: 1000,
  maxAgeMs: 10 * 60_000,
  otlpEndpoint: null,
  otelServiceName: "idrisi-web",
  roleSwitcher: false,
  oidc: null,
};

type Env = Readonly<Record<string, string | undefined>>;

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n > 0 ? n : fallback;
}

function center(raw: string | undefined): readonly [number, number] {
  const parts = (raw ?? "").split(",").map((p) => Number(p.trim()));
  const [lon, lat] = parts;
  if (
    parts.length === 2 &&
    lon !== undefined &&
    lat !== undefined &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
  ) {
    return [lon, lat];
  }
  return DEFAULT_MAP_CONFIG.center;
}

function otlpEndpoint(raw: string | undefined): string | null {
  const value = raw?.trim();
  return value && /^https?:\/\//.test(value) ? value.replace(/\/+$/, "") : null;
}

function wsUrl(raw: string | undefined, apiUrl: string): string | null {
  const value = raw?.trim();
  if (value?.toLowerCase() === "off") return null;
  if (value && /^wss?:\/\//.test(value)) return value.replace(/\/+$/, "");
  return apiUrl.replace(/^http/, "ws");
}

export function mapConfigFromEnv(env: Env): MapConfig {
  const d = DEFAULT_MAP_CONFIG;
  const apiUrl = (env["NEXT_PUBLIC_API_URL"]?.trim() || d.apiUrl).replace(/\/+$/, "");
  const issuer = env["NEXT_PUBLIC_OIDC_ISSUER"]?.trim().replace(/\/+$/, "") || null;
  const oidc =
    issuer && /^https?:\/\//.test(issuer)
      ? { issuer, clientId: env["NEXT_PUBLIC_OIDC_CLIENT_ID"]?.trim() || "idrisi-web" }
      : null;
  return {
    apiUrl,
    wsUrl: wsUrl(env["NEXT_PUBLIC_WS_URL"], apiUrl),
    styleUrl: env["NEXT_PUBLIC_MAP_STYLE_URL"]?.trim() || d.styleUrl,
    center: center(env["NEXT_PUBLIC_MAP_CENTER"]),
    zoom: positive(env["NEXT_PUBLIC_MAP_ZOOM"], d.zoom),
    pollMs: positive(env["MAP_POLL_MS"], d.pollMs),
    maxAgeMs: positive(env["MAP_MAX_AGE_SECONDS"], d.maxAgeMs / 1000) * 1000,
    otlpEndpoint: otlpEndpoint(env["NEXT_PUBLIC_OTEL_EXPORTER_OTLP_ENDPOINT"]),
    otelServiceName: env["NEXT_PUBLIC_OTEL_SERVICE_NAME"]?.trim() || d.otelServiceName,
    roleSwitcher:
      oidc === null && env["NEXT_PUBLIC_ENABLE_ROLE_SWITCHER"]?.trim().toLowerCase() === "true",
    oidc,
  };
}
