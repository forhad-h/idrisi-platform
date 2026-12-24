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
 *   `read` and `verify`).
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

import { AUDIT_READERS, ROLES, readableClassifications, type Role } from "./roles.js";

export type AuditAction = "read" | "verify";

export interface Authorizer {
  /** Classification codes `role` may read, lowest first. */
  readable(role: Role): Promise<readonly string[]>;
  /** May `role` read or verify the audit log? */
  canUseAuditLog(role: Role, action: AuditAction): Promise<boolean>;
  /** Where decisions come from, for logs: `cerbos` or `built-in`. */
  readonly source: "cerbos" | "built-in";
}

export const builtInAuthorizer: Authorizer = {
  source: "built-in",
  readable: async (role) => readableClassifications(role),
  canUseAuditLog: async (role) => AUDIT_READERS.includes(role),
};

export class AuthorizerError extends Error {
  override readonly name = "AuthorizerError";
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
}

/** Decisions from a Cerbos PDP over its HTTP API (`POST /api/check/resources`). */
export function cerbosAuthorizer(baseUrl: string, options: CerbosOptions = {}): Authorizer {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/check/resources`;
  const ttlMs = options.ttlMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 2000;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<Role, RoleDecisions>();
  const inFlight = new Map<Role, Promise<RoleDecisions>>();

  async function ask(role: Role): Promise<RoleDecisions> {
    const body = {
      requestId: `idrisi-${role}-${now()}`,
      // One principal per role: the role table is what's being decided.
      principal: { id: `role:${role}`, roles: [role] },
      resources: [
        ...CLASSIFICATION_CODES.map((code) => ({
          actions: ["read"],
          resource: { kind: "classified", id: code, attr: { classification: code } },
        })),
        { actions: ["read", "verify"], resource: { kind: "audit_log", id: "chain" } },
      ],
    };
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AuthorizerError(`Cerbos unreachable at ${baseUrl}: ${(error as Error).message}`);
    }
    if (!res.ok) throw new AuthorizerError(`Cerbos answered ${res.status}`);
    const { results } = (await res.json()) as { results?: CheckResult[] };
    const allowed = (kind: string, id: string, action: string) =>
      results?.find((r) => r.resource.kind === kind && r.resource.id === id)?.actions[action] ===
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
    readable: async (role) => (await decisions(role)).readable,
    canUseAuditLog: async (role, action) => (await decisions(role)).audit[action],
  };
}

/** Every role's decisions, for comparing two authorizers. */
export async function decisionTable(authorizer: Authorizer) {
  const out: Record<string, { readable: readonly string[]; read: boolean; verify: boolean }> = {};
  for (const role of ROLES) {
    out[role] = {
      readable: await authorizer.readable(role),
      read: await authorizer.canUseAuditLog(role, "read"),
      verify: await authorizer.canUseAuditLog(role, "verify"),
    };
  }
  return out;
}
