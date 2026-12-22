/** The API's root router. `AppRouter` is the type the web app's tRPC client imports. */
import { router } from "../trpc.js";
import { entitiesRouter, tracksRouter } from "./entities.js";
import { geofencesRouter } from "./geofences.js";

export const appRouter = router({
  entities: entitiesRouter,
  tracks: tracksRouter,
  geofences: geofencesRouter,
});

export type AppRouter = typeof appRouter;
