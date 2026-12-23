import type { EntitySummary, TrackPoint } from "@idrisi/shared";
import { describe, expect, it, vi } from "vitest";

import { AircraftFeed, TRACK_PAGE, type FeedApi } from "../feed";
import { entity, point } from "./fixtures";

const T0 = Date.parse("2026-12-22T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function fakeApi(entities: EntitySummary[], pages: TrackPoint[][]) {
  const api = {
    listEntities: vi.fn<FeedApi["listEntities"]>(async () => entities),
    recentTracks: vi.fn<FeedApi["recentTracks"]>(async () => pages.shift() ?? []),
  };
  return api;
}

describe("AircraftFeed", () => {
  it("loads entities, then applies new points looking back past the newest one", async () => {
    let now = T0 + 5_000;
    const api = fakeApi([entity("a", point("a", iso(T0)))], [[point("a", iso(T0 + 4_000), -73.5)]]);
    const feed = new AircraftFeed({
      api,
      pollMs: 1000,
      maxAgeMs: 600_000,
      overlapMs: 60_000,
      now: () => now,
    });
    await feed.tick();

    expect(api.listEntities).toHaveBeenCalledWith({
      entityType: "aircraft",
      seenWithinMs: 600_000,
      limit: 5000,
    });
    expect(api.recentTracks).toHaveBeenCalledWith({ sinceMs: T0 - 60_000, limit: TRACK_PAGE });
    const state = feed.getState();
    expect(state.status).toBe("ok");
    expect(state.aircraft).toHaveLength(1);
    expect(state.aircraft[0]).toMatchObject({ lon: -73.5, callsign: "DAL123" });

    now += 1000;
    await feed.tick();
    // The cursor moved to the newest point; entities aren't fetched again yet.
    expect(api.recentTracks).toHaveBeenLastCalledWith({
      sinceMs: T0 + 4_000 - 60_000,
      limit: TRACK_PAGE,
    });
    expect(api.listEntities).toHaveBeenCalledTimes(1);
  });

  it("reads the next page at once when a page is full", async () => {
    const full = Array.from({ length: TRACK_PAGE }, (_, i) => point(`e${i}`, iso(T0 + i)));
    const api = fakeApi([], [full, [point("late", iso(T0 + TRACK_PAGE))]]);
    const feed = new AircraftFeed({
      api,
      pollMs: 1000,
      maxAgeMs: 600_000,
      now: () => T0 + TRACK_PAGE,
    });
    await feed.tick();
    expect(api.recentTracks).toHaveBeenCalledTimes(2);
    expect(api.recentTracks).toHaveBeenLastCalledWith({
      sinceMs: T0 + TRACK_PAGE - 1,
      limit: TRACK_PAGE,
    });
    expect(feed.getState().aircraft).toHaveLength(TRACK_PAGE + 1);
  });

  it("refreshes entities soon after an unknown aircraft appears", async () => {
    let now = T0;
    const api = fakeApi([], [[point("new", iso(T0))]]);
    const feed = new AircraftFeed({ api, pollMs: 1000, maxAgeMs: 600_000, now: () => now });
    await feed.tick();
    expect(api.listEntities).toHaveBeenCalledTimes(1);
    now += 1000;
    await feed.tick();
    expect(api.listEntities).toHaveBeenCalledTimes(1);
    now += 5000;
    api.listEntities.mockResolvedValueOnce([entity("new", point("new", iso(T0)), "UAL9")]);
    await feed.tick();
    expect(api.listEntities).toHaveBeenCalledTimes(2);
    expect(feed.getState().aircraft[0]).toMatchObject({
      callsign: "UAL9",
      country: "United States",
    });
  });

  it("reports an unreachable API and keeps the last picture", async () => {
    const api = fakeApi([entity("a", point("a", iso(T0)))], []);
    const feed = new AircraftFeed({ api, pollMs: 1000, maxAgeMs: 600_000, now: () => T0 });
    await feed.tick();
    api.recentTracks.mockRejectedValueOnce(new Error("fetch failed"));
    await feed.tick();
    expect(feed.getState()).toMatchObject({
      status: "error",
      error: "fetch failed",
      updatedAt: T0,
    });
    expect(feed.getState().aircraft).toHaveLength(1);
  });

  it("drops aircraft that stopped reporting", async () => {
    let now = T0;
    const api = fakeApi([entity("a", point("a", iso(T0)))], []);
    const feed = new AircraftFeed({
      api,
      pollMs: 1000,
      maxAgeMs: 60_000,
      refreshMs: 1e9,
      now: () => now,
    });
    await feed.tick();
    expect(feed.getState().aircraft).toHaveLength(1);
    now += 61_000;
    await feed.tick();
    expect(feed.getState().aircraft).toHaveLength(0);
  });
});

describe("AircraftFeed with a live source", () => {
  function liveFeed(api: ReturnType<typeof fakeApi>, now: () => number) {
    return new AircraftFeed({ api, pollMs: 1000, maxAgeMs: 600_000, now });
  }

  it("stops polling for points while live, catching up once per connect", async () => {
    const now = T0 + 5_000;
    const api = fakeApi([entity("a", point("a", iso(T0)))], []);
    const feed = liveFeed(api, () => now);
    await feed.tick();
    expect(api.recentTracks).toHaveBeenCalledTimes(1);

    // Connected: the next round catches up, later rounds read no points.
    feed.liveOpened();
    await feed.tick();
    await feed.tick();
    await feed.tick();
    expect(api.recentTracks).toHaveBeenCalledTimes(2);
    expect(feed.getState().mode).toBe("live");

    feed.applyLive([point("a", iso(T0 + 4_000), -73.4)]);
    expect(feed.getState()).toMatchObject({ status: "ok", mode: "live" });
    expect(feed.getState().aircraft[0]).toMatchObject({ lon: -73.4 });
  });

  it("falls back to polling when the live source drops", async () => {
    const api = fakeApi([], []);
    const feed = liveFeed(api, () => T0);
    feed.liveOpened();
    await feed.tick(); // the catch-up read
    await feed.tick();
    expect(api.recentTracks).toHaveBeenCalledTimes(1);
    feed.liveClosed();
    expect(feed.getState().mode).toBe("polling");
    await feed.tick();
    expect(api.recentTracks).toHaveBeenCalledTimes(2);
  });

  it("asks for entity details soon after an unknown aircraft is pushed", async () => {
    let now = T0;
    const api = fakeApi([], []);
    const feed = liveFeed(api, () => now);
    feed.liveOpened();
    await feed.tick();
    expect(api.listEntities).toHaveBeenCalledTimes(1);
    feed.applyLive([point("new", iso(T0))]);
    now += 5_000;
    await feed.tick();
    expect(api.listEntities).toHaveBeenCalledTimes(2);
  });
});

describe("AircraftFeed and other sources", () => {
  it("ignores points from non-aircraft sources (earthquakes share the track stream)", async () => {
    const api = fakeApi([], [[{ ...point("q", iso(T0)), source: "usgs" }, point("a", iso(T0))]]);
    const feed = new AircraftFeed({ api, pollMs: 1000, maxAgeMs: 600_000, now: () => T0 });
    await feed.tick();
    expect(feed.getState().aircraft.map((a) => a.id)).toEqual(["a"]);
    feed.applyLive([{ ...point("q2", iso(T0 + 1)), source: "usgs" }]);
    expect(feed.getState().aircraft.map((a) => a.id)).toEqual(["a"]);
  });
});
