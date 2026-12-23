import { describe, expect, it } from "vitest";

import { TABLE_COLUMNS, type TrackRow } from "../index.js";
import { columnsOf } from "../types/columns.js";

describe("TABLE_COLUMNS", () => {
  it("covers README §8's six core tables, then the later ones", () => {
    expect(Object.keys(TABLE_COLUMNS)).toEqual([
      "entities",
      "tracks",
      "geofences",
      "alerts",
      "news_events",
      "audit_log",
      "rules",
      "rule_presence",
    ]);
  });

  it("lists each column once, frozen", () => {
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      expect(new Set(columns).size, table).toBe(columns.length);
      expect(Object.isFrozen(columns), table).toBe(true);
    }
  });
});

describe("columnsOf", () => {
  it("keeps key order", () => {
    type Row = Pick<TrackRow, "ts" | "h3_cell">;
    expect(columnsOf<Row>({ ts: true, h3_cell: true })).toEqual(["ts", "h3_cell"]);
  });
});
