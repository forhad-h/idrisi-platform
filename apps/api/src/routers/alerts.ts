/**
 * `rules.*` and `alerts.*` (Plan 12). The worker's evaluator fires the
 * alerts; the API stores rules, lists alerts and acknowledges them.
 *
 *   GET  /trpc/rules.list?input={"geofenceId":"<uuid>"}
 *   POST /trpc/rules.create   {"name":"Aircraft at JFK","geofenceId":"<uuid>","entityType":"aircraft"}
 *   POST /trpc/rules.update   {"id":"<uuid>","active":false}
 *   POST /trpc/rules.delete   {"id":"<uuid>"}
 *   GET  /trpc/alerts.list?input={"unacknowledgedOnly":true}
 *   GET  /trpc/alerts.unacknowledgedCount
 *   POST /trpc/alerts.acknowledge   {"id":"<uuid>"}
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  acknowledgeAlert,
  createRule,
  deleteRule,
  listAlerts,
  listRules,
  unacknowledgedCount,
  updateRule,
} from "../db/alerts.js";
import { getGeofence } from "../db/geofences.js";
import { publicProcedure, requireChange, router, type Context } from "../trpc.js";

const severity = z.enum(["info", "warning", "critical"]);
const channels = z
  .array(z.enum(["log", "webhook"]))
  .min(1)
  .max(2);
const entityType = z.string().trim().min(1).max(64).nullable();
const idInput = z.object({ id: z.uuid() }).strict();

function notFound(what: string, id: string): never {
  throw new TRPCError({ code: "NOT_FOUND", message: `No ${what} ${id}` });
}

async function readableRuleOr404(ctx: Context, id: string): Promise<void> {
  const rules = await listRules(ctx.db, undefined, { readable: ctx.viewer.readable });
  if (!rules.some((r) => r.id === id)) notFound("rule", id);
}

export const rulesRouter = router({
  list: publicProcedure
    .input(z.object({ geofenceId: z.uuid().optional() }).strict().optional())
    .query(({ ctx, input }) =>
      listRules(ctx.db, input?.geofenceId, { readable: ctx.viewer.readable }),
    ),

  create: publicProcedure
    .input(
      z
        .object({
          name: z.string().trim().min(1).max(200),
          geofenceId: z.uuid(),
          entityType: entityType.optional(),
          severity: severity.optional(),
          channels: channels.optional(),
          active: z.boolean().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      await requireChange(ctx, { kind: "rule", action: "create" });
      // A rule on a geofence the role can't see is refused as if it didn't exist.
      if (!(await getGeofence(ctx.db, input.geofenceId, { readable: ctx.viewer.readable }))) {
        notFound("geofence", input.geofenceId);
      }
      return createRule(ctx.db, input).catch((error: unknown) => {
        if ((error as { code?: string }).code === "23503") notFound("geofence", input.geofenceId);
        throw error;
      });
    }),

  update: publicProcedure
    .input(
      z
        .object({
          id: z.uuid(),
          name: z.string().trim().min(1).max(200).optional(),
          entityType: entityType.optional(),
          severity: severity.optional(),
          channels: channels.optional(),
          active: z.boolean().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...patch } = input;
      await requireChange(ctx, { kind: "rule", action: "update" });
      await readableRuleOr404(ctx, id);
      return (await updateRule(ctx.db, id, patch)) ?? notFound("rule", id);
    }),

  delete: publicProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireChange(ctx, { kind: "rule", action: "delete" });
    await readableRuleOr404(ctx, input.id);
    return (await deleteRule(ctx.db, input.id))
      ? { id: input.id, deleted: true as const }
      : notFound("rule", input.id);
  }),
});

export const alertsRouter = router({
  list: publicProcedure
    .input(
      z
        .object({
          unacknowledgedOnly: z.boolean().optional(),
          limit: z.number().int().min(1).max(1000).optional(),
        })
        .strict()
        .optional(),
    )
    .query(({ ctx, input }) =>
      listAlerts(ctx.db, {
        unacknowledgedOnly: input?.unacknowledgedOnly ?? false,
        limit: input?.limit ?? 100,
        readable: ctx.viewer.readable,
      }),
    ),

  unacknowledgedCount: publicProcedure.query(async ({ ctx }) => ({
    count: await unacknowledgedCount(ctx.db, { readable: ctx.viewer.readable }),
  })),

  acknowledge: publicProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    await requireChange(ctx, { kind: "alert", action: "acknowledge" });
    return (
      (await acknowledgeAlert(ctx.db, input.id, { readable: ctx.viewer.readable })) ??
      notFound("alert", input.id)
    );
  }),
});
