/**
 * The aircraft points layer, built for large fleets (Plan 14).
 *
 * The live map moves every aircraft four times a second. Going through
 * deck.gl's per-object accessors means a JavaScript call per aircraft per
 * attribute on every move; instead the caller fills packed typed arrays in
 * one loop and deck.gl uploads them as they are ("binary attributes").
 * Above `ICON_LIMIT` aircraft the heading icons give way to plain dots
 * (ScatterplotLayer): at that density icons overlap into noise, and dots
 * cost far less to draw.
 *
 * With binary data deck.gl's picking reports `info.index`, not the object:
 * the caller maps the index back to its own array.
 */
import type { Layer } from "@deck.gl/core";
import { IconLayer, ScatterplotLayer } from "@deck.gl/layers";

import { AIRCRAFT_ICON } from "../components/icon";

/** Above this many aircraft, dots instead of heading icons. */
export const ICON_LIMIT = 20_000;

export interface AircraftBuffers {
  readonly length: number;
  /** lon, lat per aircraft. */
  readonly positions: Float32Array;
  /** Degrees counter-clockwise (deck.gl's sense): minus the heading. */
  readonly angles: Float32Array;
  /** r, g, b, a (0-255) per aircraft. */
  readonly colors: Uint8Array;
  /** Pixels: icon size, or dot radius. */
  readonly sizes: Float32Array;
}

export interface AircraftSample {
  lon: number;
  lat: number;
  headingDeg: number;
  color: readonly [number, number, number, number];
  /** Drawn bigger (the selected aircraft). */
  highlighted: boolean;
}

/**
 * Fills fresh buffers for `length` aircraft: `sample(i, out)` writes the
 * i-th aircraft into `out` (one reused object, so no garbage per aircraft).
 */
export function fillAircraftBuffers(
  length: number,
  sample: (index: number, out: AircraftSample) => void,
): AircraftBuffers {
  const dots = length > ICON_LIMIT;
  const positions = new Float32Array(length * 2);
  const angles = new Float32Array(length);
  const colors = new Uint8Array(length * 4);
  const sizes = new Float32Array(length);
  const out: AircraftSample = {
    lon: 0,
    lat: 0,
    headingDeg: 0,
    color: [0, 0, 0, 0],
    highlighted: false,
  };
  for (let i = 0; i < length; i += 1) {
    sample(i, out);
    positions[i * 2] = out.lon;
    positions[i * 2 + 1] = out.lat;
    angles[i] = -out.headingDeg;
    colors[i * 4] = out.color[0];
    colors[i * 4 + 1] = out.color[1];
    colors[i * 4 + 2] = out.color[2];
    colors[i * 4 + 3] = out.color[3];
    sizes[i] = dots ? (out.highlighted ? 6 : 2.5) : out.highlighted ? 32 : 22;
  }
  return { length, positions, angles, colors, sizes };
}

export interface AircraftLayerOptions {
  readonly id?: string;
  readonly pickable?: boolean;
}

/** Icons up to `ICON_LIMIT` aircraft, dots above it, from packed buffers. */
export function aircraftLayer(buffers: AircraftBuffers, options: AircraftLayerOptions = {}): Layer {
  const id = options.id ?? "aircraft";
  const pickable = options.pickable ?? true;
  const common = {
    length: buffers.length,
    attributes: {
      getPosition: { value: buffers.positions, size: 2 },
    },
  };
  if (buffers.length > ICON_LIMIT) {
    return new ScatterplotLayer({
      id,
      pickable,
      radiusUnits: "pixels",
      stroked: false,
      data: {
        ...common,
        attributes: {
          ...common.attributes,
          getFillColor: { value: buffers.colors, size: 4, normalized: true },
          getRadius: { value: buffers.sizes, size: 1 },
        },
      },
    });
  }
  return new IconLayer({
    id,
    pickable,
    // Flat on the map, so the heading stays true to north when the map rotates.
    billboard: false,
    sizeUnits: "pixels",
    getIcon: () => AIRCRAFT_ICON,
    data: {
      ...common,
      attributes: {
        ...common.attributes,
        getAngle: { value: buffers.angles, size: 1 },
        getColor: { value: buffers.colors, size: 4, normalized: true },
        getSize: { value: buffers.sizes, size: 1 },
      },
    },
  });
}
