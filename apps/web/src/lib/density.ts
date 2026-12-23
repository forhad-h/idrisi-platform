/**
 * Density views (Plan 14). Each map layer can show its data as points (the
 * default), a heatmap, or a hexagon grid that counts what falls in each cell.
 * The pick is per layer and kept in the URL-free local state of the map.
 */
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers";
import type { Layer } from "@deck.gl/core";

export const DENSITY_MODES = ["points", "heatmap", "hexagons"] as const;
export type DensityMode = (typeof DENSITY_MODES)[number];

export const DENSITY_LABELS: Record<DensityMode, string> = {
  points: "Points",
  heatmap: "Heatmap",
  hexagons: "Hexagons",
};

export function isDensityMode(value: string): value is DensityMode {
  return (DENSITY_MODES as readonly string[]).includes(value);
}

/** Cool-to-hot ramp shared by both density views, so they read alike. */
export const DENSITY_COLORS: [number, number, number][] = [
  [37, 52, 148],
  [44, 127, 184],
  [65, 182, 196],
  [127, 205, 187],
  [254, 204, 92],
  [240, 59, 32],
];

export interface DensityOptions<T> {
  /** Base id; the deck layer is `${id}-heatmap` or `${id}-hexagons`. */
  readonly id: string;
  readonly mode: Exclude<DensityMode, "points">;
  readonly data: readonly T[];
  readonly getPosition: (d: T) => [number, number];
  /** How much each item counts; 1 when left out. */
  readonly getWeight?: (d: T) => number;
  /** Hexagon size in metres; pick it for the layer's usual spread. */
  readonly hexRadiusM: number;
  /** Changes whenever positions move, so deck.gl re-aggregates. */
  readonly positionKey?: unknown;
}

/** The deck.gl layer for a heatmap or hexagon view of `data`. */
export function densityLayer<T>(o: DensityOptions<T>): Layer {
  const getWeight = o.getWeight ?? (() => 1);
  if (o.mode === "heatmap") {
    return new HeatmapLayer<T>({
      id: `${o.id}-heatmap`,
      data: o.data as T[],
      getPosition: o.getPosition,
      getWeight,
      radiusPixels: 40,
      intensity: 1,
      threshold: 0.05,
      colorRange: DENSITY_COLORS,
      updateTriggers: { getPosition: [o.positionKey] },
    });
  }
  return new HexagonLayer<T>({
    id: `${o.id}-hexagons`,
    data: o.data as T[],
    getPosition: o.getPosition,
    getColorWeight: getWeight,
    colorAggregation: "SUM",
    radius: o.hexRadiusM,
    coverage: 0.9,
    opacity: 0.6,
    extruded: false,
    colorRange: DENSITY_COLORS,
    pickable: false,
    updateTriggers: { getPosition: [o.positionKey] },
  });
}

/**
 * How much an earthquake counts in a density view: one magnitude step is
 * about 32 times the energy, which would wash out everything but the largest,
 * so weight grows linearly instead (M2 counts 1, M6 counts 5).
 */
export function quakeWeight(magnitude: number | null): number {
  if (magnitude === null || !Number.isFinite(magnitude)) return 1;
  return Math.max(1, Math.min(8, magnitude - 1));
}
