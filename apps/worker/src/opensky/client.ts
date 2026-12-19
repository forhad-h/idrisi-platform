/**
 * HTTP client for OpenSky's `/states/all`, anonymous by default, OAuth2
 * client credentials when configured (OpenSky accepts no other login).
 *
 * The client reports what happened; it never retries on its own except
 * once after a 401 with a fresh token. Rate limiting is the caller's call.
 */
import type { OpenSkyCredentials } from "../config.js";
import type { Bbox } from "./bbox.js";
import { parseStatesResponse, type StatesResponse } from "./state-vector.js";

export type FetchFn = typeof fetch;

/** Thrown for failures that produce no HTTP answer: network, timeout, unreadable body, token errors. */
export class OpenSkyError extends Error {
  override readonly name = "OpenSkyError";
  constructor(
    message: string,
    /** HTTP status when there was one (token endpoint errors). */
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export type FetchStatesResult =
  | {
      readonly kind: "ok";
      readonly status: number;
      readonly response: StatesResponse;
      /** `X-Rate-Limit-Remaining`: credits left today, when OpenSky sends it. */
      readonly rateLimitRemaining: number | null;
    }
  | {
      readonly kind: "rate_limited";
      readonly status: 429;
      /** `X-Rate-Limit-Retry-After-Seconds`, when sent. */
      readonly retryAfterSeconds: number | null;
      readonly rateLimitRemaining: number | null;
    }
  | {
      readonly kind: "http_error";
      readonly status: number;
      /** First 200 characters of the body, for the log line. */
      readonly detail: string;
    };

export interface OpenSkyClientOptions {
  readonly apiUrl: string;
  readonly tokenUrl: string;
  readonly timeoutMs: number;
  readonly credentials?: OpenSkyCredentials;
  readonly fetch?: FetchFn;
  /** Clock for token expiry (tests). */
  readonly now?: () => number;
}

/** Refresh a token this long before OpenSky says it expires. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

function headerNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

async function bodySnippet(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 200);
  } catch {
    return "";
  }
}

/**
 * Fetches and caches an OAuth2 access token (client credentials grant).
 * Concurrent callers share one request.
 */
export class TokenProvider {
  private token: { value: string; expiresAt: number } | undefined;
  private pending: Promise<string> | undefined;

  constructor(
    private readonly tokenUrl: string,
    private readonly credentials: OpenSkyCredentials,
    private readonly fetchFn: FetchFn,
    private readonly timeoutMs: number,
    private readonly now: () => number,
  ) {}

  /** Drops the cached token, so the next call fetches a new one. */
  invalidate(): void {
    this.token = undefined;
  }

  async get(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now()) return this.token.value;
    this.pending ??= this.request().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async request(): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchFn(this.tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.credentials.clientId,
          client_secret: this.credentials.clientSecret,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new OpenSkyError(
        `OpenSky token request failed: ${(error as Error).message}`,
        undefined,
        {
          cause: error,
        },
      );
    }
    if (!response.ok) {
      throw new OpenSkyError(
        `OpenSky token request answered ${response.status} (check OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET)`,
        response.status,
      );
    }
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (typeof body?.access_token !== "string" || body.access_token === "") {
      throw new OpenSkyError("OpenSky token response has no access_token", response.status);
    }
    // OpenSky documents 30-minute tokens; trust expires_in when present.
    const lifetimeMs = typeof body.expires_in === "number" ? body.expires_in * 1000 : 30 * 60_000;
    this.token = {
      value: body.access_token,
      expiresAt: this.now() + Math.max(0, lifetimeMs - TOKEN_EXPIRY_MARGIN_MS),
    };
    return body.access_token;
  }
}

export class OpenSkyClient {
  private readonly fetchFn: FetchFn;
  private readonly tokens: TokenProvider | undefined;

  constructor(private readonly options: OpenSkyClientOptions) {
    this.fetchFn = options.fetch ?? fetch;
    this.tokens = options.credentials
      ? new TokenProvider(
          options.tokenUrl,
          options.credentials,
          this.fetchFn,
          options.timeoutMs,
          options.now ?? Date.now,
        )
      : undefined;
  }

  /** `"oauth2"` with credentials, else `"anonymous"`. */
  get auth(): "oauth2" | "anonymous" {
    return this.tokens ? "oauth2" : "anonymous";
  }

  /** The request URL for a bounding box. */
  statesUrl(bbox: Bbox): string {
    const params = new URLSearchParams({
      lamin: String(bbox.lamin),
      lomin: String(bbox.lomin),
      lamax: String(bbox.lamax),
      lomax: String(bbox.lomax),
    });
    return `${this.options.apiUrl}/states/all?${params.toString()}`;
  }

  async fetchStates(bbox: Bbox): Promise<FetchStatesResult> {
    let response = await this.get(bbox);
    if (response.status === 401 && this.tokens) {
      // Expired or revoked token: one retry with a fresh one.
      await bodySnippet(response);
      this.tokens.invalidate();
      response = await this.get(bbox);
    }

    const rateLimitRemaining = headerNumber(response.headers, "x-rate-limit-remaining");
    if (response.status === 429) {
      await bodySnippet(response);
      return {
        kind: "rate_limited",
        status: 429,
        retryAfterSeconds: headerNumber(response.headers, "x-rate-limit-retry-after-seconds"),
        rateLimitRemaining,
      };
    }
    if (!response.ok) {
      return { kind: "http_error", status: response.status, detail: await bodySnippet(response) };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      throw new OpenSkyError("OpenSky answered with a body that is not JSON", response.status, {
        cause: error,
      });
    }
    try {
      return {
        kind: "ok",
        status: response.status,
        response: parseStatesResponse(body),
        rateLimitRemaining,
      };
    } catch (error) {
      throw new OpenSkyError((error as Error).message, response.status, { cause: error });
    }
  }

  private async get(bbox: Bbox): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.tokens) headers["authorization"] = `Bearer ${await this.tokens.get()}`;
    try {
      return await this.fetchFn(this.statesUrl(bbox), {
        headers,
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      throw new OpenSkyError(`OpenSky request failed: ${(error as Error).message}`, undefined, {
        cause: error,
      });
    }
  }
}
