/** The tRPC instance and the context every procedure receives. */
import { initTRPC } from "@trpc/server";

import type { Queryable } from "./db/client.js";

export interface Context {
  /** The Postgres pool (or a client inside a transaction). */
  readonly db: Queryable;
}

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;
