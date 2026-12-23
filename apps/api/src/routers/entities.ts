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

import { getEntity, listEntities, rangeTracks, recentTracks } from "../db/queries.js";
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
      readable: ctx.viewer.readable,
      ...(input?.source ? { source: input.source } : {}),
      ...(input?.entityType ? { entityType: input.entityType } : {}),
      ...(input?.seenWithinMs ? { seenWithinMs: input.seenWithinMs } : {}),
      limit: input?.limit ?? ENTITIES_DEFAULT_LIMIT,
    }),
  ),

  /** Audited (Plan 16). An entity above the viewer's clearance is NOT_FOUND, not FORBIDDEN. */
  byId: publicProcedure
    .meta({ audit: { action: "view_entity", resourceType: "entity" } })
    .input(z.object({ id: z.uuid() }).strict())
    .query(async ({ ctx, input }) => {
      const entity = await getEntity(ctx.db, input.id, { readable: ctx.viewer.readable });
      if (!entity) throw new TRPCError({ code: "NOT_FOUND", message: `No entity ${input.id}` });
      return entity;
    }),
});

/** Playback windows are at most a day (Plan 13). */
export const TRACKS_MAX_RANGE_MS = DAY_MS;

export const rangeInput = z
  .object({
    /** Epoch ms, inclusive. */
    fromMs: z.number().int().nonnegative(),
    /** Epoch ms, inclusive; at most a day after `fromMs`. */
    toMs: z.number().int().nonnegative(),
    entityId: z.uuid().optional(),
    /** The last point of the previous page. */
    after: z.object({ ts: z.iso.datetime(), entityId: z.uuid() }).strict().optional(),
    limit: z.number().int().min(1).max(TRACKS_MAX_LIMIT).optional(),
  })
  .strict()
  .refine((i) => i.toMs >= i.fromMs, { message: "toMs must not be before fromMs" })
  .refine((i) => i.toMs - i.fromMs <= TRACKS_MAX_RANGE_MS, {
    message: "the window can be at most 24 hours",
  });

export const tracksRouter = router({
  /**
   * Points in a time window, oldest first (Plan 13 playback):
   * GET /trpc/tracks.range?input={"fromMs":…,"toMs":…}
   */
  range: publicProcedure.input(rangeInput).query(({ ctx, input }) =>
    rangeTracks(ctx.db, {
      readable: ctx.viewer.readable,
      from: new Date(input.fromMs),
      to: new Date(input.toMs),
      ...(input.entityId ? { entityId: input.entityId } : {}),
      ...(input.after
        ? { after: { ts: new Date(input.after.ts), entityId: input.after.entityId } }
        : {}),
      limit: input.limit ?? TRACKS_DEFAULT_LIMIT,
    }),
  ),

  recent: publicProcedure.input(recentInput).query(({ ctx, input }) => {
    const now = Date.now();
    let sinceMs = input?.sinceMs ?? now - TRACKS_DEFAULT_WINDOW_MS;
    // Without an entity the scan spans every aircraft: keep it to a day.
    if (!input?.entityId) sinceMs = Math.max(sinceMs, now - TRACKS_MAX_WINDOW_ALL_MS);
    return recentTracks(ctx.db, {
      readable: ctx.viewer.readable,
      ...(input?.entityId ? { entityId: input.entityId } : {}),
      since: new Date(sinceMs),
      limit: input?.limit ?? TRACKS_DEFAULT_LIMIT,
    });
  }),
});
