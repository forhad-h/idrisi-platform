/** The tRPC instance and the context every procedure receives. */
import { TRPCError, initTRPC } from "@trpc/server";

import type { AuditOutcome, AuditSink } from "./audit/log.js";
import type { Queryable } from "./db/client.js";
import {
  builtInAuthorizer,
  type AuditAction,
  type Authorizer,
  type Change,
} from "./security/authz.js";
import { viewerFor, type Role, type Viewer } from "./security/roles.js";

export interface Context {
  /** The Postgres pool (or a client inside a transaction). */
  readonly db: Queryable;
  /** Who is asking, as which role (Plan 16). */
  readonly viewer: Viewer;
  /** Access decisions (Cerbos in a running stack). */
  readonly authorizer: Authorizer;
  /** Appends to the audit log; absent in unit tests with a stub database. */
  readonly audit?: AuditSink;
  /** The caller's address and browser, recorded in audit rows. */
  readonly client?: { readonly ip: string | null; readonly userAgent: string | null };
}

/** Per-procedure settings. */
export interface Meta {
  /**
   * Plan 16: write an audit row for this procedure. Mutations are audited
   * whether or not they say so (action = the procedure path).
   */
  readonly audit?: { readonly action: string; readonly resourceType?: string };
}

/** A context for scripts and tests: the default role, no audit sink. */
export function plainContext(db: Queryable, role: Role = "analyst"): Context {
  return { db, viewer: viewerFor(role), authorizer: builtInAuthorizer };
}

const t = initTRPC.context<Context>().meta<Meta>().create();

function outcomeOf(error: unknown): AuditOutcome {
  return error instanceof TRPCError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")
    ? "denied"
    : "error";
}

function resourceIdOf(input: unknown): string | null {
  if (input && typeof input === "object" && "id" in input) {
    const id = (input as { id: unknown }).id;
    return typeof id === "string" ? id : null;
  }
  return null;
}

/** Writes one audit row per audited call, with its outcome. */
const audited = t.middleware(async ({ ctx, meta, type, path, getRawInput, next }) => {
  const spec = meta?.audit ?? (type === "mutation" ? { action: path } : undefined);
  if (!spec || !ctx.audit) return next();
  const result = await next();
  const input = await getRawInput().catch(() => undefined);
  await ctx.audit({
    actor: ctx.viewer.actor,
    role: ctx.viewer.role,
    action: spec.action,
    resourceType: spec.resourceType ?? null,
    resourceId: resourceIdOf(input),
    outcome: result.ok ? "ok" : outcomeOf(result.error),
    ip: ctx.client?.ip ?? null,
    userAgent: ctx.client?.userAgent ?? null,
  });
  return result;
});

export const router = t.router;
export const publicProcedure = t.procedure.use(audited);

/** Only roles the authorizer allows this audit-log action; others get FORBIDDEN (and an audit row). */
export function auditLogProcedure(action: AuditAction) {
  return publicProcedure.use(async ({ ctx, next }) => {
    if (!(await ctx.authorizer.canUseAuditLog(ctx.viewer.role, action))) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `Your role may not ${action} the audit log`,
      });
    }
    return next();
  });
}

/** Throws FORBIDDEN unless the authorizer lets the caller's role make `change`. */
export async function requireChange(ctx: Context, change: Change): Promise<void> {
  if (!(await ctx.authorizer.canChange(ctx.viewer.role, change))) {
    const what =
      change.kind === "geofence"
        ? `${change.action} a ${change.classification} geofence`
        : `${change.action} ${change.kind === "rule" ? "alert rules" : "alerts"}`;
    throw new TRPCError({ code: "FORBIDDEN", message: `Your role may not ${what}` });
  }
}
