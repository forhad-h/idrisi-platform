/**
 * Access decisions (Plan 16, part 2): Cerbos decides, the API asks.
 *
 * Policies live in `infra/cerbos/policies/` and run in the Cerbos PDP
 * (`CERBOS_URL`). Two questions come up:
 *
 * - which classification codes a role may read (resource `classified`,
 *   action `read`, one resource per code), used to filter every query and
 *   the live feed;
 * - whether a role may use the audit log (resource `audit_log`, actions
 *   `read` and `verify`);
 * - whether a role may change something: a geofence at a given
 *   classification (`geofence`: create, update, delete), an alert rule
 *   (`rule`: create, update, delete) or an alert (`alert`: acknowledge).
 *
 * Answers are cached per role for `ttlMs`, so a policy change takes effect
 * within that time without a restart. A failed lookup is an error, never an
 * allow: the request fails.
 *
 * `builtInAuthorizer` answers the same questions from the role table in
 * `roles.ts`. It serves unit tests and a dev API started without Cerbos; a
 * test against a real Cerbos keeps the two in agreement.
 */
import { CLASSIFICATION_CODES } from "bayt-al-hikma/classification";
import {
  EndpointPool,
  httpHealthCheck,
  parseEndpoints,
  withFailover,
  type Endpoint,
  type SwitchEvent,
} from "bayt-al-hikma/failover";

import { AUDIT_READERS, ROLES, WRITERS, readableClassifications, type Role } from "./roles.js";

export type AuditAction = "read" | "verify";

export type Change =
  | {
      readonly kind: "geofence";
      readonly action: "create" | "update" | "delete";
      readonly classification: string;
    }
  | { readonly kind: "rule"; readonly action: "create" | "update" | "delete" }
  | { readonly kind: "alert"; readonly action: "acknowledge" };

export interface Authorizer {
  /** Classification codes `role` may read, lowest first. */
  readable(role: Role): Promise<readonly string[]>;
  /** May `role` read or verify the audit log? */
  canUseAuditLog(role: Role, action: AuditAction): Promise<boolean>;
  /** May `role` make this change? */
  canChange(role: Role, change: Change): Promise<boolean>;
  /** Where decisions come from, for logs: `cerbos` or `built-in`. */
  readonly source: "cerbos" | "built-in";
  /** Stops background work (Cerbos health checks). */
  close?(): void;
}

export const builtInAuthorizer: Authorizer = {
  source: "built-in",
  readable: async (role) => readableClassifications(role),
  canUseAuditLog: async (role) => AUDIT_READERS.includes(role),
  canChange: async (role, change) =>
    WRITERS.includes(role) &&
    (change.kind !== "geofence" || readableClassifications(role).includes(change.classification)),
};

export class AuthorizerError extends Error {
  override readonly name = "AuthorizerError";
  /** True when another Cerbos instance may answer (unreachable, 5xx), false for our own mistake (4xx). */
  readonly retryable: boolean;
  constructor(message: string, retryable = true) {
    super(message);
    this.retryable = retryable;
  }
}

interface CheckResult {
  readonly resource: { readonly id: string; readonly kind: string };
  readonly actions: Readonly<Record<string, string>>;
}

interface RoleDecisions {
  readonly readable: readonly string[];
  readonly audit: Readonly<Record<AuditAction, boolean>>;
  readonly until: number;
}

export interface CerbosOptions {
  /** @default 30000 */
  readonly ttlMs?: number;
  /** @default 2000 */
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** With several PDPs: time between health checks. @default 2000 */
  readonly healthIntervalMs?: number;
  /** With several PDPs: told when decisions move to another one. */
  readonly onSwitch?: (event: SwitchEvent<Endpoint>) => void;
}

/**
 * Decisions from Cerbos over its HTTP API (`POST /api/check/resources`).
 *
 * `urls` is one PDP or several in priority order (`CERBOS_URL`, comma
 * separated, optionally `name=url`; `bayt-al-hikma/failover`). With several,
 * the first healthy one answers: each is health-checked (`/_cerbos/health`)
 * in the background, a request that can't reach one or gets a 5xx moves on to
 * the next at once, and decisions move back once the first recovers. When
 * none answers, every call fails (closed), as with one.
 */
export function cerbosAuthorizer(urls: string, options: CerbosOptions = {}): Authorizer {
  const endpoints = parseEndpoints(urls);
  if (endpoints.length === 0) throw new AuthorizerError("no Cerbos URL", false);
  const ttlMs = options.ttlMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 2000;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<Role, RoleDecisions>();
  const inFlight = new Map<Role, Promise<RoleDecisions>>();
  const changeCache = new Map<string, { allowed: boolean; until: number }>();

  const pool =
    endpoints.length > 1
      ? new EndpointPool(endpoints, {
          check: httpHealthCheck("/_cerbos/health", doFetch),
          intervalMs: options.healthIntervalMs ?? 2000,
          timeoutMs,
          now,
          ...(options.onSwitch ? { onSwitch: options.onSwitch } : {}),
        }).start()
      : null;

  async function checkAt(
    endpoint: Endpoint,
    role: Role,
    resources: object[],
  ): Promise<CheckResult[]> {
    const body = {
      requestId: `idrisi-${role}-${now()}`,
      // One principal per role: the role table is what's being decided.
      principal: { id: `role:${role}`, roles: [role] },
      resources,
    };
    let res: Response;
    try {
      res = await doFetch(`${endpoint.url.replace(/\/+$/, "")}/api/check/resources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AuthorizerError(
        `Cerbos unreachable at ${endpoint.url}: ${(error as Error).message}`,
      );
    }
    if (!res.ok) {
      throw new AuthorizerError(
        `Cerbos at ${endpoint.url} answered ${res.status}`,
        res.status >= 500,
      );
    }
    return ((await res.json()) as { results?: CheckResult[] }).results ?? [];
  }

  async function check(role: Role, resources: object[]): Promise<CheckResult[]> {
    if (!pool) return checkAt(endpoints[0] as Endpoint, role, resources);
    try {
      const { result } = await withFailover(
        pool,
        (endpoint) => checkAt(endpoint, role, resources),
        (error) => !(error instanceof AuthorizerError) || error.retryable,
      );
      return result;
    } catch (error) {
      if (error instanceof AuthorizerError) throw error;
      throw new AuthorizerError(`no Cerbos answered: ${(error as Error).message}`);
    }
  }

  async function ask(role: Role): Promise<RoleDecisions> {
    const results = await check(role, [
      ...CLASSIFICATION_CODES.map((code) => ({
        actions: ["read"],
        resource: { kind: "classified", id: code, attr: { classification: code } },
      })),
      { actions: ["read", "verify"], resource: { kind: "audit_log", id: "chain" } },
    ]);
    const allowed = (kind: string, id: string, action: string) =>
      results.find((r) => r.resource.kind === kind && r.resource.id === id)?.actions[action] ===
      "EFFECT_ALLOW";
    return {
      readable: CLASSIFICATION_CODES.filter((code) => allowed("classified", code, "read")),
      audit: {
        read: allowed("audit_log", "chain", "read"),
        verify: allowed("audit_log", "chain", "verify"),
      },
      until: now() + ttlMs,
    };
  }

  async function decisions(role: Role): Promise<RoleDecisions> {
    const hit = cache.get(role);
    if (hit && hit.until > now()) return hit;
    const pending = inFlight.get(role);
    if (pending) return pending;
    const p = ask(role)
      .then((d) => {
        cache.set(role, d);
        return d;
      })
      .finally(() => inFlight.delete(role));
    inFlight.set(role, p);
    return p;
  }

  return {
    source: "cerbos",
    close: () => pool?.stop(),
    readable: async (role) => (await decisions(role)).readable,
    canUseAuditLog: async (role, action) => (await decisions(role)).audit[action],
    canChange: async (role, change) => {
      const classification = change.kind === "geofence" ? change.classification : "";
      const key = `${role}|${change.kind}|${change.action}|${classification}`;
      const hit = changeCache.get(key);
      if (hit && hit.until > now()) return hit.allowed;
      const results = await check(role, [
        {
          actions: [change.action],
          resource: {
            kind: change.kind,
            id: "change",
            ...(change.kind === "geofence" ? { attr: { classification } } : {}),
          },
        },
      ]);
      const allowed = results[0]?.actions[change.action] === "EFFECT_ALLOW";
      changeCache.set(key, { allowed, until: now() + ttlMs });
      return allowed;
    },
  };
}

/** Every role's decisions, for comparing two authorizers. */
export async function decisionTable(authorizer: Authorizer) {
  const out: Record<
    string,
    {
      readable: readonly string[];
      read: boolean;
      verify: boolean;
      geofenceWrites: Record<string, string[]>;
      rule: string[];
      alert: string[];
    }
  > = {};
  const ok = async (role: Role, change: Change) => authorizer.canChange(role, change);
  for (const role of ROLES) {
    const geofenceWrites: Record<string, string[]> = {};
    for (const code of CLASSIFICATION_CODES) {
      geofenceWrites[code] = [];
      for (const action of ["create", "update", "delete"] as const) {
        if (await ok(role, { kind: "geofence", action, classification: code })) {
          geofenceWrites[code].push(action);
        }
      }
    }
    const rule: string[] = [];
    for (const action of ["create", "update", "delete"] as const) {
      if (await ok(role, { kind: "rule", action })) rule.push(action);
    }
    out[role] = {
      readable: await authorizer.readable(role),
      read: await authorizer.canUseAuditLog(role, "read"),
      verify: await authorizer.canUseAuditLog(role, "verify"),
      geofenceWrites,
      rule,
      alert: (await ok(role, { kind: "alert", action: "acknowledge" })) ? ["acknowledge"] : [],
    };
  }
  return out;
}
