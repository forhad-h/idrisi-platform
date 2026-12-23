/**
 * One OpenSky fetch ("tick"): fetch the bounding box, parse, store, and log
 * exactly one structured line saying what happened.
 *
 * The BullMQ scheduler in `queue.ts` runs it every `OPENSKY_INTERVAL_MS`.
 * After a 429 the tick records when OpenSky allows the next call (Redis, so
 * every worker replica sees it) and the ticks before then log
 * `backing_off` instead of spending more of the quota.
 */
import type { Logger, LogLevel, Sql } from "@idrisi/db";

import type { OpenSkyBox } from "bayt-al-hikma/geo";
import type { FetchStatesResult, SkipReason } from "bayt-al-hikma/opensky";

import { withSpan } from "bayt-al-hikma/telemetry";

import { parseObservations } from "../opensky/observation.js";
import { recordsIngested, tracer } from "../telemetry/index.js";
import type { PublishPoints } from "../realtime/publish.js";
import { writeObservations } from "../store/observations.js";

/** Remembers until when OpenSky asked us to stop calling. */
export interface BackoffStore {
  /** Epoch ms before which no request should go out, or null. */
  get(): Promise<number | null>;
  set(untilMs: number): Promise<void>;
}

export interface OpenSkyTickDeps {
  readonly client: {
    readonly auth: "oauth2" | "anonymous";
    fetchStates(bbox: OpenSkyBox): Promise<FetchStatesResult>;
  };
  readonly sql: Sql;
  readonly bbox: OpenSkyBox;
  readonly resolution: number;
  readonly log: Logger;
  readonly backoff: BackoffStore;
  /** Pushes new points to the realtime stream (Plan 08). Absent: nothing is published. */
  readonly publish?: PublishPoints;
  readonly now?: () => number;
}

export type TickOutcome = "stored" | "rate_limited" | "backing_off" | "http_error" | "error";

/** What one tick did; also the BullMQ job's return value. */
export interface TickSummary {
  readonly outcome: TickOutcome;
  /** HTTP status of the states request (0 when none was made or none came back). */
  readonly status: number;
  readonly durationMs: number;
  /** State vectors OpenSky returned. */
  readonly records: number;
  readonly entitiesInserted: number;
  readonly entitiesUpdated: number;
  readonly tracksInserted: number;
  /** Stream entries published for the new points (Plan 08). */
  readonly published: number;
  readonly skipped: Record<SkipReason, number>;
}

/** When a 429 carries no retry-after header, wait this long. */
export const DEFAULT_RATE_LIMIT_BACKOFF_MS = 5 * 60_000;

const LOG_MSG = "opensky fetch";

/** One tick inside an `opensky.fetch` span (store in a child `opensky.upsert`). */
export function runOpenSkyTick(deps: OpenSkyTickDeps): Promise<TickSummary> {
  return withSpan(
    tracer,
    "opensky.fetch",
    { "opensky.auth": deps.client.auth, "opensky.bbox": JSON.stringify(deps.bbox) },
    async (span) => {
      const summary = await tick(deps);
      span.setAttributes({
        "opensky.outcome": summary.outcome,
        "http.response.status_code": summary.status,
        "opensky.records": summary.records,
        "opensky.tracks_inserted": summary.tracksInserted,
      });
      if (summary.tracksInserted > 0) recordsIngested.opensky.add(summary.tracksInserted);
      return summary;
    },
  );
}

async function tick(deps: OpenSkyTickDeps): Promise<TickSummary> {
  const now = deps.now ?? Date.now;
  const started = now();
  const base = {
    status: 0,
    records: 0,
    entitiesInserted: 0,
    entitiesUpdated: 0,
    tracksInserted: 0,
    published: 0,
    skipped: { malformed: 0, no_position: 0 },
  };
  const finish = (
    level: LogLevel,
    summary: Omit<TickSummary, "durationMs">,
    extra: Record<string, unknown> = {},
  ): TickSummary => {
    const result = { ...summary, durationMs: now() - started };
    deps.log({
      level,
      msg: LOG_MSG,
      outcome: result.outcome,
      status: result.status,
      records: result.records,
      entities_inserted: result.entitiesInserted,
      entities_updated: result.entitiesUpdated,
      tracks_inserted: result.tracksInserted,
      published: result.published,
      skipped_malformed: result.skipped.malformed,
      skipped_no_position: result.skipped.no_position,
      duration_ms: result.durationMs,
      auth: deps.client.auth,
      bbox: deps.bbox,
      ...extra,
    });
    return result;
  };

  try {
    const until = await deps.backoff.get();
    if (until !== null && until > started) {
      return finish(
        "info",
        { ...base, outcome: "backing_off" },
        {
          retry_at: new Date(until).toISOString(),
        },
      );
    }

    const fetched = await deps.client.fetchStates(deps.bbox);
    if (fetched.kind === "rate_limited") {
      const waitMs =
        fetched.retryAfterSeconds !== null && fetched.retryAfterSeconds > 0
          ? fetched.retryAfterSeconds * 1000
          : DEFAULT_RATE_LIMIT_BACKOFF_MS;
      const retryAt = now() + waitMs;
      await deps.backoff.set(retryAt);
      return finish(
        "warn",
        { ...base, outcome: "rate_limited", status: 429 },
        {
          retry_at: new Date(retryAt).toISOString(),
          rate_limit_remaining: fetched.rateLimitRemaining,
        },
      );
    }
    if (fetched.kind === "http_error") {
      return finish(
        "warn",
        { ...base, outcome: "http_error", status: fetched.status },
        {
          detail: fetched.detail,
        },
      );
    }

    const parsed = parseObservations(fetched.response, deps.resolution);
    const target = { source: "opensky", entityType: "aircraft" } as const;
    const { inserted, ...written } = await withSpan(
      tracer,
      "opensky.upsert",
      { "opensky.observations": parsed.observations.length },
      () => writeObservations(deps.sql, target, parsed.observations),
    );
    // The points are stored whatever happens here: a Redis outage stops the
    // live map, not ingestion.
    let published = 0;
    let publishError: string | undefined;
    if (deps.publish && inserted.length > 0) {
      try {
        published = await deps.publish(target, inserted);
      } catch (error) {
        publishError = (error as Error).message;
      }
    }
    return finish(
      publishError === undefined ? "info" : "warn",
      {
        outcome: "stored",
        status: fetched.status,
        records: fetched.response.states?.length ?? 0,
        ...written,
        published,
        skipped: parsed.skipped,
      },
      {
        ...(publishError === undefined ? {} : { publish_error: publishError }),
        duplicates: parsed.duplicates,
        rate_limit_remaining: fetched.rateLimitRemaining,
        opensky_time: fetched.response.time,
      },
    );
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    const { status } = err as { status?: unknown };
    finish(
      "error",
      { ...base, outcome: "error", status: typeof status === "number" ? status : 0 },
      {
        error: err.name,
        detail: err.message,
      },
    );
    throw err;
  }
}
