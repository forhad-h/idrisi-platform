import { describe, expect, it, vi } from "vitest";

import type { TrackPoint } from "@idrisi/shared";

import { buildTimeline, lerpHeading, loadTimeline, PAGE, positionsAt } from "../playback";

const T0 = Date.parse("2026-12-23T00:00:00.000Z");
const pt = (id: string, ms: number, lon: number, lat: number, heading = 90): TrackPoint => ({
  entity_id: id,
  ts: new Date(ms).toISOString(),
  geom: { type: "Point", coordinates: [lon, lat] },
  altitude_m: 1000 + (ms - T0) / 1000,
  velocity_mps: 200,
  heading_deg: heading,
  accuracy_m: null,
  h3_cell: null,
  source: "opensky",
});

describe("positionsAt", () => {
  const timeline = buildTimeline(T0, T0 + 3_600_000, [
    pt("a", T0, -74, 40.7),
    pt("a", T0 + 60_000, -73.9, 40.7),
    pt("b", T0 + 30_000, -73.8, 40.6),
  ]);

  it("interpolates between reports (golden: halfway along a parallel)", () => {
    const [a] = positionsAt(timeline, T0 + 30_000).filter((x) => x.id === "a");
    expect(a?.lon).toBeCloseTo(-73.95, 3);
    expect(a?.lat).toBeCloseTo(40.7, 2);
    expect(a?.altitudeM).toBeCloseTo(1030, 5);
    expect(a?.ts).toBe(T0 + 30_000);
  });

  it("hides an aircraft before its first report and after its hold", () => {
    expect(positionsAt(timeline, T0 + 10_000).map((x) => x.id)).toEqual(["a"]);
    expect(
      positionsAt(timeline, T0 + 60_000 + 29_000)
        .map((x) => x.id)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(positionsAt(timeline, T0 + 60_000 + 61_000).map((x) => x.id)).toEqual([]);
  });

  it("differs between two moments (what playback shows)", () => {
    const early = positionsAt(timeline, T0)[0];
    const late = positionsAt(timeline, T0 + 60_000)[0];
    expect(early?.lon).not.toBe(late?.lon);
  });
});

describe("lerpHeading", () => {
  it("turns the short way round north", () => {
    expect(lerpHeading(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpHeading(10, 350, 0.25)).toBeCloseTo(5, 6);
    expect(lerpHeading(null, 90, 0.5)).toBe(90);
  });
});

describe("loadTimeline", () => {
  it("pages through the window and attaches aircraft details", async () => {
    const full = Array.from({ length: PAGE }, (_, i) => pt(`e${i}`, T0 + i, -74, 40.7));
    const range = vi
      .fn()
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([pt("late", T0 + PAGE, -74, 40.7)]);
    const listEntities = vi.fn().mockResolvedValue([]);
    const timeline = await loadTimeline(
      { range, listEntities },
      T0,
      T0 + 3_600_000,
      T0 + 3_600_000,
    );
    expect(range).toHaveBeenCalledTimes(2);
    expect(range.mock.calls[1]?.[0]).toMatchObject({
      after: { ts: full.at(-1)?.ts, entityId: `e${PAGE - 1}` },
    });
    expect(timeline.tracks.size).toBe(PAGE + 1);
    expect(timeline.truncated).toBe(false);
  });
});
