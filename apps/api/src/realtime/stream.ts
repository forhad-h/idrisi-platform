/**
 * Tails the worker's Redis Stream (`REDIS_TRACKS_STREAM`) and hands each
 * batch of new points to the hub.
 *
 * It starts at the stream's end (`$`): history is the database's job, and a
 * browser catches up with `tracks.recent` when it connects. If Redis goes
 * away the reader retries every `retryMs`; when Redis comes back it carries
 * on from the last entry it read.
 */
import type { AlertSummary, TrackPoint } from "@idrisi/shared";

import { entryToTrackPoint } from "./events.js";

/** The one Redis command the reader needs (an ioredis client fits). */
export interface StreamSource {
  xread(...args: (string | number)[]): Promise<[string, [string, string[]][]][] | null>;
  disconnect(): void;
}

export interface StreamReaderOptions<T> {
  /** A connection of its own: XREAD BLOCK holds it. */
  readonly redis: StreamSource;
  readonly stream: string;
  /** One entry's fields (name, value, name, value …) to an item, or null to skip it. */
  readonly parse: (fields: readonly string[]) => T | null;
  readonly onItems: (items: readonly T[]) => void;
  readonly log?: (level: "info" | "warn", msg: string, detail?: Record<string, unknown>) => void;
  /** @default 5000 */
  readonly blockMs?: number;
  /** Entries per read. @default 1000 */
  readonly count?: number;
  /** @default 1000 */
  readonly retryMs?: number;
}

export class StreamReader<T> {
  private running = false;
  private lastId = "$";
  private loop: Promise<void> | null = null;
  private failing = false;

  constructor(private readonly opts: StreamReaderOptions<T>) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.opts.redis.disconnect();
    await this.loop;
  }

  private async run(): Promise<void> {
    const { redis, stream } = this.opts;
    while (this.running) {
      try {
        const result = await redis.xread(
          "COUNT",
          this.opts.count ?? 1000,
          "BLOCK",
          this.opts.blockMs ?? 5000,
          "STREAMS",
          stream,
          this.lastId,
        );
        if (this.failing) {
          this.failing = false;
          this.opts.log?.("info", "track stream reconnected", { stream });
        }
        const entries = result?.[0]?.[1] ?? [];
        const items: T[] = [];
        for (const [id, fields] of entries) {
          this.lastId = id;
          const item = this.opts.parse(fields);
          if (item !== null) items.push(item);
        }
        if (items.length > 0) this.opts.onItems(items);
      } catch (error) {
        if (!this.running) return;
        if (!this.failing) {
          this.failing = true;
          this.opts.log?.("warn", "track stream unavailable", {
            stream,
            detail: (error as Error).message,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, this.opts.retryMs ?? 1000));
      }
    }
  }
}

/** Reads the worker's tracks stream (field `event`, position event v1). */
export class TrackStreamReader extends StreamReader<TrackPoint> {
  constructor(
    opts: Omit<StreamReaderOptions<TrackPoint>, "parse" | "onItems"> & {
      readonly onPoints: (points: readonly TrackPoint[]) => void;
    },
  ) {
    super({
      ...opts,
      parse: (fields) => entryToTrackPoint(fieldValue(fields, "event")),
      onItems: opts.onPoints,
    });
  }
}

/** Reads the worker's alerts stream (field `alert`, `AlertSummary` JSON). */
export class AlertStreamReader extends StreamReader<AlertSummary> {
  constructor(
    opts: Omit<StreamReaderOptions<AlertSummary>, "parse" | "onItems"> & {
      readonly onAlerts: (alerts: readonly AlertSummary[]) => void;
    },
  ) {
    super({
      ...opts,
      parse: (fields) => parseAlert(fieldValue(fields, "alert")),
      onItems: opts.onAlerts,
    });
  }
}

function parseAlert(json: string | undefined): AlertSummary | null {
  if (json === undefined) return null;
  try {
    const value = JSON.parse(json) as Partial<AlertSummary>;
    return typeof value.id === "string" && typeof value.message === "string"
      ? (value as AlertSummary)
      : null;
  } catch {
    return null;
  }
}

function fieldValue(fields: readonly string[], name: string): string | undefined {
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === name) return fields[i + 1];
  }
  return undefined;
}
