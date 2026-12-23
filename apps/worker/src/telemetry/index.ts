/**
 * The worker's spans and metrics (Plan 06), on `bayt-al-hikma/telemetry`.
 * Until `main` starts the SDK every call here is a no-op, so tests and
 * scripts pay nothing.
 *
 * Counters are lazy (bayt-al-hikma 0.6): each is made on first use, so one
 * declared at import time still records once the SDK starts.
 */
import { getTracer, lazyCounter } from "bayt-al-hikma/telemetry";

export const tracer = getTracer("@idrisi/worker");

const count = (name: string, description: string) =>
  lazyCounter("@idrisi/worker", name, { description });

/** Track points stored, by source (`opensky.records_ingested_total` in the roadmap). */
export const recordsIngested = {
  opensky: count("opensky.records_ingested_total", "OpenSky track points stored"),
  usgs: count("usgs.records_ingested_total", "USGS earthquakes stored (one point each)"),
};

/** Alerts fired by the evaluator. */
export const alertsFired = count("alerts.fired_total", "Alerts written by the alert evaluator");
