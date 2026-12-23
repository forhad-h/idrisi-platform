/**
 * Keeps the map's aircraft current.
 *
 * With a live source (Plan 08), new points are pushed over a WebSocket and
 * nothing polls for them: on each (re)connect the feed reads `tracks.recent`
 * once to fill the gap, then applies what arrives. While the live feed is
 * down it falls back to polling (Plan 05):
 *
 * - `entities.list` once at start, then every `refreshMs` and whenever new
 *   aircraft show up, for callsigns and countries;
 * - `tracks.recent` every `pollMs` for new points. A point's time is when
 *   the aircraft reported it, not when it was stored, so a later fetch can
 *   store a point older than the newest one already seen. Each poll therefore
 *   looks back `overlapMs` before the newest point, and older points are
 *   ignored by `applyPoints`.
 *
 * The state is a plain snapshot for React's `useSyncExternalStore`.
 */
import type { AlertSummary, EntitySummary, TrackPoint } from "@idrisi/shared";

import type { LiveSource } from "./live";
import {
  applyPoints,
  fromEntity,
  infoOf,
  pruneStale,
  type Aircraft,
  type AircraftInfo,
} from "./aircraft";

export interface FeedApi {
  listEntities(input: {
    entityType: string;
    seenWithinMs: number;
    limit: number;
  }): Promise<EntitySummary[]>;
  recentTracks(input: { sinceMs: number; limit: number }): Promise<TrackPoint[]>;
}

export interface FeedOptions {
  readonly api: FeedApi;
  readonly pollMs: number;
  readonly maxAgeMs: number;
  /** @default 30_000 */
  readonly refreshMs?: number;
  /** @default 60_000 */
  readonly overlapMs?: number;
  /** Pushes new points; absent, the feed polls every `pollMs`. */
  readonly live?: LiveSource;
  /** Alerts that arrive on the live feed (Plan 12). */
  readonly onAlert?: (alert: AlertSummary) => void;
  readonly now?: () => number;
}

export interface FeedState {
  readonly status: "loading" | "ok" | "error";
  /** `live` while points are pushed, `polling` otherwise. */
  readonly mode: "live" | "polling";
  readonly aircraft: readonly Aircraft[];
  /** Why the last request failed. */
  readonly error: string | null;
  /** When the API last answered (epoch ms, browser clock). */
  readonly updatedAt: number | null;
}

export const ENTITY_LIMIT = 5000;
/** Sources whose points are aircraft; earthquakes and other feeds share the track stream. */
export const AIRCRAFT_SOURCES: ReadonlySet<string> = new Set(["opensky"]);

function aircraftOnly(points: readonly TrackPoint[]): readonly TrackPoint[] {
  return points.every((p) => AIRCRAFT_SOURCES.has(p.source))
    ? points
    : points.filter((p) => AIRCRAFT_SOURCES.has(p.source));
}
export const TRACK_PAGE = 5000;
/** Pages read in one poll before waiting for the next. */
const MAX_PAGES = 5;
/** New aircraft trigger an entities refresh at most this often. */
const UNKNOWN_REFRESH_MS = 5000;

export class AircraftFeed {
  private readonly aircraft = new Map<string, Aircraft>();
  private readonly info = new Map<string, AircraftInfo>();
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private state: FeedState = {
    status: "loading",
    mode: "polling",
    aircraft: [],
    error: null,
    updatedAt: null,
  };
  /** Newest point time seen, epoch ms. */
  private cursor = 0;
  private lastRefresh = 0;
  private refreshWanted = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inFlight = false;
  private kickWanted = false;
  private liveConnected = false;
  private catchUpWanted = false;
  private disconnectLive: (() => void) | null = null;

  constructor(private readonly opts: FeedOptions) {
    this.now = opts.now ?? Date.now;
  }

  getState = (): FeedState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(): void {
    if (this.running) return;
    this.running = true;
    this.disconnectLive =
      this.opts.live?.connect({
        onOpen: () => this.liveOpened(),
        onPoints: (points) => this.applyLive(points),
        onAlert: (alert) => this.opts.onAlert?.(alert),
        onClose: () => this.liveClosed(),
      }) ?? null;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.disconnectLive?.();
    this.disconnectLive = null;
    this.liveConnected = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Exposed for tests: the live source connected. */
  liveOpened(): void {
    this.liveConnected = true;
    this.catchUpWanted = true;
    this.kick();
  }

  /** Exposed for tests: the live source dropped; polling takes over. */
  liveClosed(): void {
    this.liveConnected = false;
    this.publish({ ...this.patch(), mode: "polling" });
    this.kick();
  }

  /** Exposed for tests: points pushed by the live source. */
  applyLive(points: readonly TrackPoint[]): void {
    const { unknown } = applyPoints(this.aircraft, this.info, aircraftOnly(points));
    if (unknown > 0) this.refreshWanted = true;
    for (const p of points) this.cursor = Math.max(this.cursor, Date.parse(p.ts));
    const now = this.now();
    pruneStale(this.aircraft, now, this.opts.maxAgeMs);
    this.publish({ status: "ok", mode: "live", error: null, updatedAt: now });
  }

  /** One round: refresh entities when due, then read new points. Exposed for tests. */
  async tick(): Promise<void> {
    const now = this.now();
    try {
      const refreshMs = this.opts.refreshMs ?? 30_000;
      if (
        this.lastRefresh === 0 ||
        now - this.lastRefresh >= refreshMs ||
        (this.refreshWanted && now - this.lastRefresh >= UNKNOWN_REFRESH_MS)
      ) {
        await this.refreshEntities(now);
      }
      const live = this.liveConnected;
      if (!live || this.catchUpWanted) {
        this.catchUpWanted = false;
        await this.readPoints(now);
      }
      pruneStale(this.aircraft, now, this.opts.maxAgeMs);
      this.publish({ status: "ok", mode: live ? "live" : "polling", error: null, updatedAt: now });
    } catch (error) {
      this.publish({
        ...this.patch(),
        status: "error",
        error: (error as Error).message,
      });
    }
  }

  private async loop(): Promise<void> {
    if (!this.running) return;
    this.inFlight = true;
    this.kickWanted = false;
    try {
      await this.tick();
    } finally {
      this.inFlight = false;
    }
    if (!this.running) return;
    // Live: no polling for points, only the entity refresh check.
    const delay = this.kickWanted
      ? 0
      : this.liveConnected
        ? Math.min(UNKNOWN_REFRESH_MS, this.opts.refreshMs ?? 30_000)
        : this.opts.pollMs;
    this.timer = setTimeout(() => void this.loop(), delay);
  }

  /** Runs a round now, or right after the one in progress. */
  private kick(): void {
    if (!this.running) return;
    if (this.inFlight) {
      this.kickWanted = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    void this.loop();
  }

  private patch(): Omit<FeedState, "aircraft"> {
    const { status, mode, error, updatedAt } = this.state;
    return { status, mode, error, updatedAt };
  }

  private async refreshEntities(now: number): Promise<void> {
    const entities = await this.opts.api.listEntities({
      entityType: "aircraft",
      seenWithinMs: this.opts.maxAgeMs,
      limit: ENTITY_LIMIT,
    });
    this.lastRefresh = now;
    this.refreshWanted = false;
    for (const entity of entities) {
      const info = infoOf(entity);
      this.info.set(entity.id, info);
      const fresh = fromEntity(entity);
      const current = this.aircraft.get(entity.id);
      if (fresh && (!current || current.ts < fresh.ts)) this.aircraft.set(entity.id, fresh);
      else if (current) this.aircraft.set(entity.id, { ...current, ...info });
      if (fresh) this.cursor = Math.max(this.cursor, fresh.ts);
    }
  }

  private async readPoints(now: number): Promise<void> {
    const overlapMs = this.opts.overlapMs ?? 60_000;
    let since = Math.max(0, (this.cursor || now) - overlapMs);
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const points = await this.opts.api.recentTracks({ sinceMs: since, limit: TRACK_PAGE });
      const { unknown } = applyPoints(this.aircraft, this.info, aircraftOnly(points));
      if (unknown > 0) this.refreshWanted = true;
      const last = points.at(-1);
      if (last) this.cursor = Math.max(this.cursor, Date.parse(last.ts));
      if (points.length < TRACK_PAGE || !last) return;
      since = Date.parse(last.ts);
    }
  }

  private publish(patch: Omit<FeedState, "aircraft">): void {
    this.state = { ...patch, aircraft: [...this.aircraft.values()] };
    for (const listener of this.listeners) listener();
  }
}
