/**
 * The map's rendering benchmark (Plan 14): synthetic aircraft and frame-time
 * statistics for `/bench`. Pure functions, so they're unit-tested; the page
 * and the Playwright test that drives it live in `app/bench` and
 * `e2e/bench.e2e.ts`.
 */

export interface SyntheticAircraft {
  readonly id: number;
  readonly lon: number;
  readonly lat: number;
  readonly headingDeg: number;
  /** Degrees per second, so positions can move between frames. */
  readonly speedDegPerS: number;
  readonly altitudeM: number;
}

/** A deterministic pseudo-random sequence (mulberry32), so every run draws the same fleet. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `n` aircraft spread over a box centred on `center`, about `spanDeg` wide,
 * denser towards the middle like real traffic around a hub.
 */
export function syntheticFleet(
  n: number,
  center: readonly [number, number] = [-73.95, 40.7],
  spanDeg = 12,
  seed = 7,
): SyntheticAircraft[] {
  const next = random(seed);
  const out: SyntheticAircraft[] = [];
  for (let id = 0; id < n; id += 1) {
    // The average of two uniforms leans towards the centre.
    const dx = (next() + next() - 1) * spanDeg;
    const dy = (next() + next() - 1) * spanDeg * 0.6;
    out.push({
      id,
      lon: center[0] + dx,
      lat: center[1] + dy,
      headingDeg: next() * 360,
      speedDegPerS: 0.002 + next() * 0.003,
      altitudeM: Math.round(next() * 12_000),
    });
  }
  return out;
}

/** Where an aircraft is `seconds` after the start, flying straight on its heading. */
export function positionAt(a: SyntheticAircraft, seconds: number): [number, number] {
  const rad = (a.headingDeg * Math.PI) / 180;
  const d = a.speedDegPerS * seconds;
  return [a.lon + Math.sin(rad) * d, a.lat + Math.cos(rad) * d];
}

export interface FrameStats {
  readonly frames: number;
  /** Frames per second over the whole measurement. */
  readonly fps: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly worstMs: number;
}

/** Statistics over the gaps between consecutive animation frames, in ms. */
export function frameStats(intervalsMs: readonly number[]): FrameStats {
  if (intervalsMs.length === 0) return { frames: 0, fps: 0, p50Ms: 0, p95Ms: 0, worstMs: 0 };
  const sorted = [...intervalsMs].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const total = intervalsMs.reduce((s, x) => s + x, 0);
  const round = (x: number) => Math.round(x * 10) / 10;
  return {
    frames: intervalsMs.length,
    fps: round((intervalsMs.length * 1000) / total),
    p50Ms: round(at(0.5)),
    p95Ms: round(at(0.95)),
    worstMs: round(sorted.at(-1) ?? 0),
  };
}
