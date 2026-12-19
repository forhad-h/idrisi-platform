/** A WGS84 bounding box, as OpenSky's `lamin/lomin/lamax/lomax` parameters take it. */
export interface Bbox {
  readonly lamin: number;
  readonly lomin: number;
  readonly lamax: number;
  readonly lomax: number;
}

/**
 * Parses `lamin,lomin,lamax,lomax` (the `OPENSKY_BBOX` format), e.g. New York
 * City `40.4,-74.3,41.0,-73.6`. Throws a `RangeError` naming the problem.
 */
export function parseBbox(text: string): Bbox {
  const parts = text.split(",").map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => part === "")) {
    throw new RangeError(`expected "lamin,lomin,lamax,lomax", got ${JSON.stringify(text)}`);
  }
  const [lamin, lomin, lamax, lomax] = parts.map(Number) as [number, number, number, number];
  for (const [name, value, limit] of [
    ["lamin", lamin, 90],
    ["lamax", lamax, 90],
    ["lomin", lomin, 180],
    ["lomax", lomax, 180],
  ] as const) {
    if (!Number.isFinite(value) || Math.abs(value) > limit) {
      throw new RangeError(
        `${name} must be a number from -${limit} to ${limit}, got ${JSON.stringify(text)}`,
      );
    }
  }
  if (lamin >= lamax) throw new RangeError(`lamin must be below lamax in ${JSON.stringify(text)}`);
  if (lomin >= lomax) throw new RangeError(`lomin must be below lomax in ${JSON.stringify(text)}`);
  return { lamin, lomin, lamax, lomax };
}

/** Area in square degrees, the unit OpenSky prices `/states/all` in. */
export function bboxAreaSqDeg(bbox: Bbox): number {
  return (bbox.lamax - bbox.lamin) * (bbox.lomax - bbox.lomin);
}

/**
 * API credits one `/states/all` call over `bbox` costs (OpenSky REST docs):
 * up to 25 sq° is 1, up to 100 is 2, up to 400 is 3, more is 4.
 */
export function creditsPerRequest(bbox: Bbox): number {
  const area = bboxAreaSqDeg(bbox);
  if (area <= 25) return 1;
  if (area <= 100) return 2;
  if (area <= 400) return 3;
  return 4;
}
