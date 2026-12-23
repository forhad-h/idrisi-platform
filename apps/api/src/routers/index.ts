/** The API's root router. `AppRouter` is the type the web app's tRPC client imports. */
import { router } from "../trpc.js";
import { alertsRouter, rulesRouter } from "./alerts.js";
import { auditRouter } from "./audit.js";
import { entitiesRouter, tracksRouter } from "./entities.js";
import { geofencesRouter } from "./geofences.js";

export const appRouter = router({
  entities: entitiesRouter,
  tracks: tracksRouter,
  geofences: geofencesRouter,
  rules: rulesRouter,
  alerts: alertsRouter,
  audit: auditRouter,
});

export type AppRouter = typeof appRouter;
