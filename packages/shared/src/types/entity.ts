import type { ClassificationCode } from "bayt-al-hikma/classification";

import { columnsOf } from "./columns.js";
import type { JsonObject } from "./geo.js";

/** Where an entity comes from (README §6). Open-ended: new sources add values. */
export type EntitySource = "opensky" | "aisstream" | "firms" | "usgs" | (string & {});

/** What an entity is. Open-ended like {@link EntitySource}. */
export type EntityType = "aircraft" | "vessel" | "fire" | "earthquake" | (string & {});

/**
 * Handling level (Plan 16 redacts by role): one of the shared codes
 * `UNCLASSIFIED`, `CUI`, `CONFIDENTIAL`, `SECRET`, `TOP_SECRET` from
 * `bayt-al-hikma/classification`. Read older spellings (`UNCLASS`, `FOUO`)
 * through `normalizeClassification`. Open-ended: an unrecognised label is
 * kept as written and ranks above every known level.
 */
export type Classification = ClassificationCode | (string & {});

/**
 * A row of `entities`: one tracked thing, unique per `(source, external_id)`.
 * Column names are the database's, so a `SELECT *` row fits without mapping.
 */
export interface EntityRow {
  readonly id: string;
  /** ICAO24 for aircraft, MMSI for ships, the feed's own id otherwise. */
  readonly external_id: string;
  readonly source: EntitySource;
  readonly entity_type: EntityType;
  readonly callsign: string | null;
  readonly name: string | null;
  readonly classification: Classification | null;
  readonly metadata: JsonObject | null;
  readonly created_at: Date | null;
  readonly updated_at: Date | null;
}

/** Columns an insert must or may set; the rest have database defaults. */
export type NewEntity = Pick<EntityRow, "external_id" | "source" | "entity_type"> &
  Partial<Pick<EntityRow, "id" | "callsign" | "name" | "classification" | "metadata">>;

export const ENTITY_COLUMNS = columnsOf<EntityRow>({
  id: true,
  external_id: true,
  source: true,
  entity_type: true,
  callsign: true,
  name: true,
  classification: true,
  metadata: true,
  created_at: true,
  updated_at: true,
});
