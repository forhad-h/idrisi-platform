/**
 * Publishes every stored track point to a Redis Stream as a position event
 * v1 (`bayt-al-hikma/contracts`, `spec/position-event.v1.schema.json`), so
 * the API can push it to browsers (Plan 08) and other platforms can read
 * al-Idrisi's tracks without an adapter.
 *
 * One stream entry per point, with a single field `event` holding the
 * event's JSON. The stream is capped (`MAXLEN ~`), so a consumer that falls
 * far behind loses the oldest entries instead of Redis growing without
 * bound; the database stays the record.
 */
import { randomUUID } from "node:crypto";

import {
  POSITION_EVENT_SCHEMA_VERSION,
  type AssetType,
  type PositionEvent,
} from "bayt-al-hikma/contracts";
import { bigIntToCell } from "bayt-al-hikma/h3";

import type { InsertedPoint, WriteTarget } from "../store/observations.js";

/** The stream field that carries the event JSON. */
export const EVENT_FIELD = "event";

/** The Redis commands a publisher needs (an ioredis client fits). */
export interface StreamWriter {
  pipeline(): {
    xadd(key: string, ...args: (string | number)[]): unknown;
    exec(): Promise<[Error | null, unknown][] | null>;
  };
}

export interface PublisherOptions {
  readonly redis: StreamWriter;
  /** `REDIS_TRACKS_STREAM` @default "idrisi.tracks" */
  readonly stream: string;
  /** `REDIS_TRACKS_MAXLEN`, approximate cap on entries. @default 100000 */
  readonly maxLen: number;
}

/** Publishes one write's new points; resolves to how many entries were added. */
export type PublishPoints = (
  target: WriteTarget,
  points: readonly InsertedPoint[],
) => Promise<number>;

const ASSET_TYPES: Record<string, AssetType> = {
  aircraft: "aircraft",
  vessel: "vessel",
};

/** The position event for one stored point. Our entity id rides in `asset_metadata`. */
export function toPositionEvent(target: WriteTarget, point: InsertedPoint): PositionEvent {
  const o = point.observation;
  let h3Cell: string | null;
  try {
    h3Cell = bigIntToCell(o.h3Cell);
  } catch {
    h3Cell = null;
  }
  return {
    schema_version: POSITION_EVENT_SCHEMA_VERSION,
    event_id: randomUUID(),
    source: target.source,
    external_id: o.externalId,
    asset_type: ASSET_TYPES[target.entityType] ?? "other",
    callsign: o.callsign,
    ts: o.ts.toISOString(),
    lat: o.lat,
    lon: o.lon,
    speed_mps: o.velocityMps,
    heading_deg: o.headingDeg,
    altitude_m: o.altitudeM,
    accuracy_m: o.accuracyM,
    asset_metadata: { entity_id: point.entityId, entity_type: target.entityType, h3_cell: h3Cell },
  };
}

export function createPublisher(options: PublisherOptions): PublishPoints {
  return async (target, points) => {
    if (points.length === 0) return 0;
    const pipeline = options.redis.pipeline();
    for (const point of points) {
      pipeline.xadd(
        options.stream,
        "MAXLEN",
        "~",
        options.maxLen,
        "*",
        EVENT_FIELD,
        JSON.stringify(toPositionEvent(target, point)),
      );
    }
    const results = (await pipeline.exec()) ?? [];
    const failed = results.find(([error]) => error !== null);
    if (failed?.[0]) throw failed[0];
    return results.length;
  };
}
