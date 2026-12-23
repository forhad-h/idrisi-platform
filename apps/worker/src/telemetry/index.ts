/**
 * The worker's spans and metrics (Plan 06), on `bayt-al-hikma/telemetry`.
 * Until `main` starts the SDK every call here is a no-op, so tests and
 * scripts pay nothing.
 *
 * Instruments are looked up on each use: OpenTelemetry has no proxy for
 * meters, so a counter created at import time (before the SDK starts) would
 * stay a no-op. The SDK returns the same instrument for the same name.
 */
import { getMeter, getTracer, type Attributes } from "bayt-al-hikma/telemetry";

export const tracer = getTracer("@idrisi/worker");

function count(name: string, description: string) {
  return (value: number, attributes?: Attributes) =>
    getMeter("@idrisi/worker").createCounter(name, { description }).add(value, attributes);
}

/** Track points stored, by source (`opensky.records_ingested_total` in the roadmap). */
export const recordsIngested = {
  opensky: { add: count("opensky.records_ingested_total", "OpenSky track points stored") },
  usgs: { add: count("usgs.records_ingested_total", "USGS earthquakes stored (one point each)") },
};

/** Alerts fired by the evaluator. */
export const alertsFired = {
  add: count("alerts.fired_total", "Alerts written by the alert evaluator"),
};
