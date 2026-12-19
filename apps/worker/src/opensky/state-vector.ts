/**
 * OpenSky state vectors → observations the store can write.
 *
 * `/states/all` answers `{ time, states }`, where each state is an array in
 * a fixed field order (OpenSky REST API docs, "State Vectors"). Indices 0–16
 * are always present; index 17 (`category`) only with `extended=1`.
 */
import { cellToBigInt, latLngToCell } from "@idrisi/h3";
import type { JsonObject } from "@idrisi/shared";

import type { Observation } from "../store/observations.js";

/** Field names in index order. */
export const STATE_VECTOR_FIELDS = [
  "icao24",
  "callsign",
  "origin_country",
  "time_position",
  "last_contact",
  "longitude",
  "latitude",
  "baro_altitude",
  "on_ground",
  "velocity",
  "true_track",
  "vertical_rate",
  "sensors",
  "geo_altitude",
  "squawk",
  "spi",
  "position_source",
  "category",
] as const;

/** Fields every state vector carries (all but `category`). */
const REQUIRED_FIELDS = 17;

/** One state vector with named fields. Nullable fields are null when OpenSky has no value. */
export interface StateVector {
  readonly icao24: string;
  readonly callsign: string | null;
  readonly origin_country: string;
  /** Unix seconds of the last position update. */
  readonly time_position: number | null;
  /** Unix seconds of the last message of any kind. */
  readonly last_contact: number;
  readonly longitude: number | null;
  readonly latitude: number | null;
  /** Barometric altitude, metres. */
  readonly baro_altitude: number | null;
  readonly on_ground: boolean;
  /** Ground speed, m/s. */
  readonly velocity: number | null;
  /** Degrees clockwise from north. */
  readonly true_track: number | null;
  /** m/s, positive when climbing. */
  readonly vertical_rate: number | null;
  readonly sensors: number[] | null;
  /** Geometric altitude, metres. */
  readonly geo_altitude: number | null;
  readonly squawk: string | null;
  readonly spi: boolean;
  /** 0 ADS-B, 1 ASTERIX, 2 MLAT, 3 FLARM. */
  readonly position_source: number;
  /** Aircraft category (0–20), only with `extended=1`. */
  readonly category: number | null;
}

/** The body of `GET /states/all`. */
export interface StatesResponse {
  /** Unix seconds the states are valid for. */
  readonly time: number;
  /** Raw state arrays; null when nothing is in the box. */
  readonly states: readonly unknown[][] | null;
}

/** Why a state vector was not stored. */
export type SkipReason = "malformed" | "no_position";

export type ParseResult =
  | { readonly ok: true; readonly state: StateVector }
  | { readonly ok: false; readonly reason: SkipReason };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numOrNull = (v: unknown): number | null | undefined =>
  v === null ? null : isNum(v) ? v : undefined;
const strOrNull = (v: unknown): string | null | undefined =>
  v === null ? null : typeof v === "string" ? v : undefined;

/** Checks the body's outer shape. Throws a `TypeError` naming what is wrong. */
export function parseStatesResponse(body: unknown): StatesResponse {
  if (typeof body !== "object" || body === null) {
    throw new TypeError("OpenSky response is not a JSON object");
  }
  const { time, states } = body as { time?: unknown; states?: unknown };
  if (!isNum(time)) throw new TypeError("OpenSky response has no numeric `time`");
  if (states !== null && !Array.isArray(states)) {
    throw new TypeError("OpenSky response `states` is neither an array nor null");
  }
  return { time, states: states as unknown[][] | null };
}

/** Validates one raw state array and names its fields. */
export function parseStateVector(raw: unknown): ParseResult {
  if (!Array.isArray(raw) || raw.length < REQUIRED_FIELDS)
    return { ok: false, reason: "malformed" };
  const icao24 = typeof raw[0] === "string" ? raw[0].trim().toLowerCase() : "";
  const callsign = strOrNull(raw[1]);
  const originCountry = raw[2];
  const timePosition = numOrNull(raw[3]);
  const lastContact = raw[4];
  const longitude = numOrNull(raw[5]);
  const latitude = numOrNull(raw[6]);
  const baroAltitude = numOrNull(raw[7]);
  const onGround = raw[8];
  const velocity = numOrNull(raw[9]);
  const trueTrack = numOrNull(raw[10]);
  const verticalRate = numOrNull(raw[11]);
  const sensors = raw[12];
  const geoAltitude = numOrNull(raw[13]);
  const squawk = strOrNull(raw[14]);
  const spi = raw[15];
  const positionSource = raw[16];
  const category = raw.length > REQUIRED_FIELDS ? numOrNull(raw[17]) : null;

  if (
    !/^[0-9a-f]{6}$/.test(icao24) ||
    callsign === undefined ||
    typeof originCountry !== "string" ||
    timePosition === undefined ||
    !isNum(lastContact) ||
    longitude === undefined ||
    latitude === undefined ||
    baroAltitude === undefined ||
    typeof onGround !== "boolean" ||
    velocity === undefined ||
    trueTrack === undefined ||
    verticalRate === undefined ||
    !(sensors === null || (Array.isArray(sensors) && sensors.every(isNum))) ||
    geoAltitude === undefined ||
    squawk === undefined ||
    typeof spi !== "boolean" ||
    !isNum(positionSource) ||
    category === undefined
  ) {
    return { ok: false, reason: "malformed" };
  }
  if (
    longitude === null ||
    latitude === null ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return { ok: false, reason: "no_position" };
  }
  return {
    ok: true,
    state: {
      icao24,
      callsign,
      origin_country: originCountry,
      time_position: timePosition,
      last_contact: lastContact,
      longitude,
      latitude,
      baro_altitude: baroAltitude,
      on_ground: onGround,
      velocity,
      true_track: trueTrack,
      vertical_rate: verticalRate,
      sensors: sensors as number[] | null,
      geo_altitude: geoAltitude,
      squawk,
      spi,
      position_source: positionSource,
      category,
    },
  };
}

/**
 * Maps a state vector to an observation:
 *
 * | Row column | From |
 * |---|---|
 * | `entities.external_id` | `icao24`, lowercase |
 * | `entities.callsign` | `callsign` without OpenSky's space padding; null if blank |
 * | `entities.metadata` | `origin_country` (and `category` when present) |
 * | `tracks.ts` | `time_position`, else `last_contact` |
 * | `tracks.geom` | `longitude`, `latitude` |
 * | `tracks.altitude_m` | `baro_altitude`, else `geo_altitude` |
 * | `tracks.velocity_mps` | `velocity` |
 * | `tracks.heading_deg` | `true_track` |
 * | `tracks.h3_cell` | H3 cell of the position at `resolution` |
 * | `tracks.raw_payload` | the whole state vector, with field names |
 */
export function toObservation(state: StateVector, resolution: number): Observation {
  const lat = state.latitude as number;
  const lon = state.longitude as number;
  const callsign = state.callsign?.trim() || null;
  const metadata: JsonObject = { origin_country: state.origin_country };
  if (state.category !== null) metadata["category"] = state.category;
  const raw: JsonObject = {};
  for (const field of STATE_VECTOR_FIELDS) {
    if (field === "category" && state.category === null) continue;
    raw[field] = state[field];
  }
  return {
    externalId: state.icao24,
    callsign,
    metadata,
    ts: new Date((state.time_position ?? state.last_contact) * 1000),
    lat,
    lon,
    altitudeM: state.baro_altitude ?? state.geo_altitude,
    velocityMps: state.velocity,
    headingDeg: state.true_track,
    accuracyM: null,
    h3Cell: cellToBigInt(latLngToCell(lat, lon, resolution)),
    raw,
  };
}

export interface ParsedStates {
  readonly observations: Observation[];
  readonly skipped: Record<SkipReason, number>;
  /** Vectors dropped because the same aircraft appeared again later in the response. */
  readonly duplicates: number;
}

/**
 * Parses every state in a response. Malformed and position-less states are
 * counted, not thrown, so one bad row never loses the rest. When an aircraft
 * appears twice, the one with the newer position wins.
 */
export function parseStates(response: StatesResponse, resolution: number): ParsedStates {
  const skipped: Record<SkipReason, number> = { malformed: 0, no_position: 0 };
  const byAircraft = new Map<string, Observation>();
  let duplicates = 0;
  for (const raw of response.states ?? []) {
    const result = parseStateVector(raw);
    if (!result.ok) {
      skipped[result.reason] += 1;
      continue;
    }
    const observation = toObservation(result.state, resolution);
    const existing = byAircraft.get(observation.externalId);
    if (existing) {
      duplicates += 1;
      if (existing.ts >= observation.ts) continue;
    }
    byAircraft.set(observation.externalId, observation);
  }
  return { observations: [...byAircraft.values()], skipped, duplicates };
}
