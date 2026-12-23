/**
 * The audit log, for auditors and admins (Plan 16):
 *
 *   GET /trpc/audit.recent?input={"limit":50}
 *   GET /trpc/audit.verify          -> { ok: true, count } or the first bad row
 *   GET /trpc/audit.whoami          -> the caller's role and clearance (any role)
 */
import { z } from "zod";

import { recentAudit, verifyAuditLog } from "../audit/log.js";
import { AUDIT_READERS, ROLE_CLEARANCE } from "../security/roles.js";
import { publicProcedure, roleProcedure, router } from "../trpc.js";

export const auditRouter = router({
  recent: roleProcedure(AUDIT_READERS)
    .meta({ audit: { action: "read_audit_log", resourceType: "audit_log" } })
    .input(
      z
        .object({ limit: z.number().int().min(1).max(500).optional() })
        .strict()
        .optional(),
    )
    .query(({ ctx, input }) => recentAudit(ctx.db, input?.limit ?? 50)),

  verify: roleProcedure(AUDIT_READERS)
    .meta({ audit: { action: "verify_audit_log", resourceType: "audit_log" } })
    .query(({ ctx }) => verifyAuditLog(ctx.db)),

  whoami: publicProcedure.query(({ ctx }) => ({
    actor: ctx.viewer.actor,
    role: ctx.viewer.role,
    clearance: ROLE_CLEARANCE[ctx.viewer.role],
  })),
});
