/**
 * `entities.list`, `entities.byId` and `tracks.recent` (Plan 04).
 *
 * Over HTTP (tRPC's GET form, input as URL-encoded JSON):
 *
 *   GET /trpc/entities.list
 *   GET /trpc/entities.list?input={"source":"opensky","seenWithinMs":60000}
 *   GET /trpc/entities.byId?input={"id":"<uuid>"}
 *   GET /trpc/tracks.recent?input={"entityId":"<uuid>","sinceMs":1766059200000}
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { getEntity, listEntities, recentTracks } from "../db/queries.js";
import { publicProcedure, router } from "../trpc.js";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const ENTITIES_DEFAULT_LIMIT = 1000;
export const ENTITIES_MAX_LIMIT = 5000;
export const TRACKS_DEFAULT_LIMIT = 1000;
export const TRACKS_MAX_LIMIT = 10_000;
/** `tracks.recent` without `sinceMs` covers the last 5 minutes. */
export const TRACKS_DEFAULT_WINDOW_MS = 5 * MINUTE_MS;
/** Across all entities, `tracks.recent` looks back at most a day. */
export const TRACKS_MAX_WINDOW_ALL_MS = DAY_MS;

const name = z.string().trim().min(1).max(64);

export const listInput = z
  .object({
    source: name.optional(),
    entityType: name.optional(),
    /** Only entities whose newest point is at most this many ms old. */
    seenWithinMs: z
      .number()
      .int()
      .positive()
      .max(30 * DAY_MS)
      .optional(),
    limit: z.number().int().min(1).max(ENTITIES_MAX_LIMIT).optional(),
  })
  .strict()
  .optional();

export const recentInput = z
  .object({
    /** One entity's points; every entity's when omitted. */
    entityId: z.uuid().optional(),
    /** Epoch milliseconds; points strictly after it. Default: 5 minutes ago. */
    sinceMs: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(TRACKS_MAX_LIMIT).optional(),
  })
  .strict()
  .optional();

export const entitiesRouter = router({
  list: publicProcedure.input(listInput).query(({ ctx, input }) =>
    listEntities(ctx.db, {
      ...(input?.source ? { source: input.source } : {}),
      ...(input?.entityType ? { entityType: input.entityType } : {}),
      ...(input?.seenWithinMs ? { seenWithinMs: input.seenWithinMs } : {}),
      limit: input?.limit ?? ENTITIES_DEFAULT_LIMIT,
    }),
  ),

  byId: publicProcedure.input(z.object({ id: z.uuid() }).strict()).query(async ({ ctx, input }) => {
    const entity = await getEntity(ctx.db, input.id);
    if (!entity) throw new TRPCError({ code: "NOT_FOUND", message: `No entity ${input.id}` });
    return entity;
  }),
});

export const tracksRouter = router({
  recent: publicProcedure.input(recentInput).query(({ ctx, input }) => {
    const now = Date.now();
    let sinceMs = input?.sinceMs ?? now - TRACKS_DEFAULT_WINDOW_MS;
    // Without an entity the scan spans every aircraft: keep it to a day.
    if (!input?.entityId) sinceMs = Math.max(sinceMs, now - TRACKS_MAX_WINDOW_ALL_MS);
    return recentTracks(ctx.db, {
      ...(input?.entityId ? { entityId: input.entityId } : {}),
      since: new Date(sinceMs),
      limit: input?.limit ?? TRACKS_DEFAULT_LIMIT,
    });
  }),
});
