/**
 * OpenSky state vectors → observations the store can write.
 *
 * Fetching and parsing come from `bayt-al-hikma/opensky`; this file only maps
 * a parsed state to al-Idrisi's `entities` + `tracks` row.
 */
import { cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";
import {
  parseStates,
  positionTime,
  stateVectorRecord,
  type SkipReason,
  type StatesResponse,
  type StateVector,
} from "bayt-al-hikma/opensky";

import type { JsonObject } from "@idrisi/shared";

import type { Observation } from "../store/observations.js";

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
  return {
    externalId: state.icao24,
    callsign,
    metadata,
    ts: new Date(positionTime(state) * 1000),
    lat,
    lon,
    altitudeM: state.baro_altitude ?? state.geo_altitude,
    velocityMps: state.velocity,
    headingDeg: state.true_track,
    accuracyM: null,
    h3Cell: cellToBigInt(latLngToCell(lat, lon, resolution)),
    raw: stateVectorRecord(state) as JsonObject,
  };
}

export interface ParsedObservations {
  readonly observations: Observation[];
  readonly skipped: Record<SkipReason, number>;
  /** Vectors dropped because the same aircraft appeared again later in the response. */
  readonly duplicates: number;
}

/**
 * Parses every state in a response into observations. Malformed and
 * position-less states are counted, not thrown, and when an aircraft appears
 * twice the newer position wins.
 */
export function parseObservations(
  response: StatesResponse,
  resolution: number,
): ParsedObservations {
  const { states, skipped, duplicates } = parseStates(response);
  return {
    observations: states.map((state) => toObservation(state, resolution)),
    skipped,
    duplicates,
  };
}
