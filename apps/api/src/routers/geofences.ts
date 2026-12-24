/**
 * `geofences.*` (Plan 11): create, list, change and delete analyst-drawn
 * polygons, and ask which entities are inside.
 *
 *   GET  /trpc/geofences.list
 *   GET  /trpc/geofences.byId?input={"id":"<uuid>"}
 *   POST /trpc/geofences.create   {"name":"JFK","geom":{"type":"Polygon","coordinates":[…]}}
 *   POST /trpc/geofences.update   {"id":"<uuid>","active":false}
 *   POST /trpc/geofences.delete   {"id":"<uuid>"}
 *   GET  /trpc/geofences.inside?input={"id":"<uuid>"}      exact, PostGIS
 *   GET  /trpc/geofences.occupancy                         every active geofence, in memory
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  createGeofence,
  deleteGeofence,
  entitiesInside,
  getGeofence,
  listGeofences,
  loadIndexedGeofences,
  updateGeofence,
} from "../db/geofences.js";
import { listEntities } from "../db/queries.js";
import { GeofenceIndex } from "bayt-al-hikma/geofence";
import { normalizeClassification } from "bayt-al-hikma/classification";

import { publicProcedure, requireChange, router } from "../trpc.js";

const MINUTE_MS = 60_000;
/** "Inside" means the entity's newest point, if it is at most this old. */
export const DEFAULT_SEEN_WITHIN_MS = 10 * MINUTE_MS;
const MAX_SEEN_WITHIN_MS = 24 * 60 * MINUTE_MS;
/** Corners per ring, closing point included. */
const MAX_RING_POSITIONS = 10_000;

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z
  .array(position)
  .min(4)
  .max(MAX_RING_POSITIONS)
  .refine(
    (r) => {
      const [first, last] = [r[0], r.at(-1)];
      return (
        first !== undefined && last !== undefined && first[0] === last[0] && first[1] === last[1]
      );
    },
    { message: "each ring must be closed (last position equals the first)" },
  )
  .refine((r) => new Set(r.slice(0, -1).map((p) => `${p[0]},${p[1]}`)).size >= 3, {
    message: "a ring needs at least 3 distinct corners",
  });

export const polygonInput = z
  .object({ type: z.literal("Polygon"), coordinates: z.array(ring).min(1).max(100) })
  .strict();

const text = (max: number) => z.string().trim().min(1).max(max);
const classification = text(64);
const seenWithinMs = z.number().int().positive().max(MAX_SEEN_WITHIN_MS).optional();

export const createInput = z
  .object({
    name: text(200),
    description: z.string().trim().max(2000).nullable().optional(),
    geom: polygonInput,
    classification: classification.optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const updateInput = z
  .object({
    id: z.uuid(),
    name: text(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    geom: polygonInput.optional(),
    classification: classification.optional(),
    active: z.boolean().optional(),
  })
  .strict();

const idInput = z.object({ id: z.uuid() }).strict();

/** Postgres rejected the polygon (self-intersecting, …) or a row still points at it. */
function databaseError(error: unknown): never {
  const code = (error as { code?: string }).code;
  if (code === "23514" || code === "XX000" || code === "22023") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "The polygon is not valid (it may cross itself)",
      cause: error,
    });
  }
  if (code === "23503") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Alerts refer to this geofence; deactivate it instead",
      cause: error,
    });
  }
  throw error;
}

function notFound(id: string): never {
  throw new TRPCError({ code: "NOT_FOUND", message: `No geofence ${id}` });
}

export const geofencesRouter = router({
  list: publicProcedure
    .input(z.object({ activeOnly: z.boolean().optional() }).strict().optional())
    .query(({ ctx, input }) =>
      listGeofences(ctx.db, {
        activeOnly: input?.activeOnly ?? false,
        readable: ctx.viewer.readable,
      }),
    ),

  byId: publicProcedure.input(idInput).query(async ({ ctx, input }) => {
    return (
      (await getGeofence(ctx.db, input.id, { readable: ctx.viewer.readable })) ?? notFound(input.id)
    );
  }),

  create: publicProcedure.input(createInput).mutation(async ({ ctx, input }) => {
    await requireChange(ctx, {
      kind: "geofence",
      action: "create",
      classification: normalizeClassification(input.classification ?? "UNCLASSIFIED"),
    });
    return createGeofence(ctx.db, {
      name: input.name,
      geom: input.geom,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.classification ? { classification: input.classification } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    }).catch(databaseError);
  }),

  update: publicProcedure.input(updateInput).mutation(async ({ ctx, input }) => {
    const { id, ...patch } = input;
    const existing = await getGeofence(ctx.db, id, { readable: ctx.viewer.readable });
    if (!existing) notFound(id);
    // Allowed at both the current and the new classification.
    const current = existing.classification ?? "UNCLASSIFIED";
    await requireChange(ctx, { kind: "geofence", action: "update", classification: current });
    if (patch.classification) {
      const next = normalizeClassification(patch.classification);
      if (next !== current) {
        await requireChange(ctx, { kind: "geofence", action: "update", classification: next });
      }
    }
    const updated = await updateGeofence(ctx.db, id, {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.geom ? { geom: patch.geom } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.classification ? { classification: patch.classification } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
    }).catch(databaseError);
    return updated ?? notFound(id);
  }),

  delete: publicProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const existing = await getGeofence(ctx.db, input.id, { readable: ctx.viewer.readable });
    if (!existing) notFound(input.id);
    await requireChange(ctx, {
      kind: "geofence",
      action: "delete",
      classification: existing.classification ?? "UNCLASSIFIED",
    });
    const deleted = await deleteGeofence(ctx.db, input.id).catch(databaseError);
    return deleted ? { id: input.id, deleted: true as const } : notFound(input.id);
  }),

  inside: publicProcedure
    .input(z.object({ id: z.uuid(), seenWithinMs }).strict())
    .query(async ({ ctx, input }) => {
      const readable = { readable: ctx.viewer.readable };
      if (!(await getGeofence(ctx.db, input.id, readable))) notFound(input.id);
      const entities = await entitiesInside(
        ctx.db,
        input.id,
        input.seenWithinMs ?? DEFAULT_SEEN_WITHIN_MS,
        readable,
      );
      return { geofenceId: input.id, entities };
    }),

  occupancy: publicProcedure
    .input(z.object({ seenWithinMs }).strict().optional())
    .query(async ({ ctx, input }) => {
      const [geofences, entities] = await Promise.all([
        loadIndexedGeofences(ctx.db, { readable: ctx.viewer.readable }),
        listEntities(ctx.db, {
          seenWithinMs: input?.seenWithinMs ?? DEFAULT_SEEN_WITHIN_MS,
          limit: 100_000,
          readable: ctx.viewer.readable,
        }),
      ]);
      const index = new GeofenceIndex(geofences);
      const points = entities.flatMap((e) => {
        const at = e.last_track?.geom.coordinates;
        return at ? [{ key: e.id, lon: at[0], lat: at[1] }] : [];
      });
      const inside = index.occupancy(points);
      return geofences.map((g) => ({ geofenceId: g.id, entityIds: inside.get(g.id) ?? [] }));
    }),
});
