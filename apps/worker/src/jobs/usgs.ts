/**
 * One USGS earthquake poll (Plan 10): fetch the summary feed
 * (`USGS_FEED_URL`, default M2.5+ past week) with the last ETag, store each
 * earthquake as an `entities` row (source `usgs`, type `earthquake`, the
 * USGS event id as `external_id`) with one track point at its epicentre and
 * origin time, and log one structured line.
 *
 * USGS revises events (magnitude, depth, status): a revision refreshes the
 * entity's metadata; the point is stored once per origin time. New points
 * go to the realtime stream like aircraft, so geofence alerts and the live
 * feed see earthquakes too. Parsing is `bayt-al-hikma/usgs`.
 */
import type { Logger, LogLevel, Sql } from "@idrisi/db";

import { latLngToCellBigInt } from "bayt-al-hikma/h3";
import type { Earthquake, FetchUsgsResult } from "bayt-al-hikma/usgs";

import { withSpan } from "bayt-al-hikma/telemetry";

import type { PublishPoints } from "../realtime/publish.js";
import { recordsIngested, tracer } from "../telemetry/index.js";
import { writeObservations, type Observation } from "../store/observations.js";

export interface UsgsTickDeps {
  readonly fetchFeed: (etag: string | null) => Promise<FetchUsgsResult>;
  readonly sql: Sql;
  readonly resolution: number;
  readonly log: Logger;
  readonly publish?: PublishPoints;
  /** Holds the last ETag between ticks. */
  readonly etag: { value: string | null };
}

export type UsgsOutcome = "stored" | "not_modified" | "http_error" | "error";

export interface UsgsTickSummary {
  readonly outcome: UsgsOutcome;
  readonly status: number;
  readonly earthquakes: number;
  readonly entitiesInserted: number;
  readonly entitiesUpdated: number;
  readonly tracksInserted: number;
  readonly published: number;
  readonly durationMs: number;
}

export const USGS_TARGET = { source: "usgs", entityType: "earthquake" } as const;

export function toObservation(quake: Earthquake, resolution: number): Observation {
  return {
    externalId: quake.id,
    callsign: null,
    metadata: {
      magnitude: quake.magnitude,
      mag_type: quake.magType,
      depth_km: quake.depthKm,
      place: quake.place,
      title: quake.title,
      url: quake.url,
      status: quake.status,
      alert: quake.alert,
      tsunami: quake.tsunami,
      significance: quake.significance,
      updated: new Date(quake.updated).toISOString(),
    },
    ts: new Date(quake.time),
    lat: quake.lat,
    lon: quake.lon,
    // Depth below sea level as a negative altitude, as in position events.
    altitudeM: quake.depthKm === null ? null : -quake.depthKm * 1000,
    velocityMps: null,
    headingDeg: null,
    accuracyM: null,
    h3Cell: latLngToCellBigInt(quake.lat, quake.lon, resolution),
    raw: { ...quake },
  };
}

/** One poll inside a `usgs.fetch` span. */
export function runUsgsTick(deps: UsgsTickDeps): Promise<UsgsTickSummary> {
  return withSpan(tracer, "usgs.fetch", {}, async (span) => {
    const summary = await poll(deps);
    span.setAttributes({
      "usgs.outcome": summary.outcome,
      "http.response.status_code": summary.status,
      "usgs.earthquakes": summary.earthquakes,
      "usgs.tracks_inserted": summary.tracksInserted,
    });
    if (summary.tracksInserted > 0) recordsIngested.usgs.add(summary.tracksInserted);
    return summary;
  });
}

async function poll(deps: UsgsTickDeps): Promise<UsgsTickSummary> {
  const started = Date.now();
  const base = {
    status: 0,
    earthquakes: 0,
    entitiesInserted: 0,
    entitiesUpdated: 0,
    tracksInserted: 0,
    published: 0,
  };
  const finish = (
    level: LogLevel,
    summary: Omit<UsgsTickSummary, "durationMs">,
    extra: Record<string, unknown> = {},
  ): UsgsTickSummary => {
    const result = { ...summary, durationMs: Date.now() - started };
    deps.log({
      level,
      msg: "usgs fetch",
      outcome: result.outcome,
      status: result.status,
      earthquakes: result.earthquakes,
      entities_inserted: result.entitiesInserted,
      entities_updated: result.entitiesUpdated,
      tracks_inserted: result.tracksInserted,
      published: result.published,
      duration_ms: result.durationMs,
      ...extra,
    });
    return result;
  };

  try {
    const fetched = await deps.fetchFeed(deps.etag.value);
    if (fetched.kind === "not_modified") {
      return finish("info", { ...base, outcome: "not_modified", status: 304 });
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
    const observations = fetched.feed.earthquakes.map((q) => toObservation(q, deps.resolution));
    const { inserted, ...written } = await writeObservations(deps.sql, USGS_TARGET, observations);
    let published = 0;
    let publishError: string | undefined;
    if (deps.publish && inserted.length > 0) {
      try {
        published = await deps.publish(USGS_TARGET, inserted);
      } catch (error) {
        publishError = (error as Error).message;
      }
    }
    // Only remember the ETag once the feed is stored, so a failed write is retried in full.
    deps.etag.value = fetched.etag;
    return finish(
      publishError === undefined ? "info" : "warn",
      {
        outcome: "stored",
        status: fetched.status,
        earthquakes: observations.length,
        ...written,
        published,
      },
      {
        skipped_malformed: fetched.feed.skipped.malformed,
        skipped_no_position: fetched.feed.skipped.no_position,
        ...(publishError === undefined ? {} : { publish_error: publishError }),
      },
    );
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    finish("error", { ...base, outcome: "error" }, { error: err.name, detail: err.message });
    throw err;
  }
}
