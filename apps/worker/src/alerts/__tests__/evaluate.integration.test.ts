/**
 * The alert evaluator against a throwaway, migrated schema: enter fires
 * once, staying fires nothing, leave and re-enter fires again, the rule's
 * entity type filters. Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import type { AlertSummary, NotifyChannel } from "@idrisi/shared";
import { coveringFor } from "bayt-al-hikma/geofence";
import { cellToBigInt, latLngToCell } from "bayt-al-hikma/h3";

import { runAlertEvaluation } from "../evaluate.js";

const url = testDatabaseUrl();
const JFK = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-73.83, 40.62],
      [-73.74, 40.62],
      [-73.74, 40.67],
      [-73.83, 40.67],
      [-73.83, 40.62],
    ] as [number, number][],
  ],
};
const INSIDE = { lat: 40.6413, lon: -73.7781 };
const OUTSIDE = { lat: 40.78, lon: -73.97 };

describe.skipIf(!url)("alert evaluator (throwaway schema)", { timeout: 60_000 }, () => {
  let db: TestSchema;
  let ruleId: string;
  const entities: Record<string, string> = {};
  const notified: { alert: AlertSummary; channels: readonly NotifyChannel[] }[] = [];
  const published: AlertSummary[] = [];
  let clock = 0;

  async function at(name: string, p: { lat: number; lon: number }) {
    clock += 1;
    await db.sql`
      INSERT INTO tracks (entity_id, ts, geom, h3_cell, source)
      VALUES (${entities[name] as string}, now() - interval '1 minute' + ${clock} * interval '1 second',
              ST_SetSRID(ST_MakePoint(${p.lon}, ${p.lat}), 4326),
              ${cellToBigInt(latLngToCell(p.lat, p.lon)).toString()}::bigint, 'opensky')`;
  }
  const evaluate = () =>
    runAlertEvaluation({
      sql: db.sql,
      log: () => {},
      notify: async (alert, channels) => {
        notified.push({ alert, channels });
      },
      publish: async (alerts) => {
        published.push(...alerts);
      },
    });

  beforeAll(async () => {
    db = await createTestSchema(url ?? "", "test_alerts");
    const covering = coveringFor(JFK);
    const [g] = await db.sql<{ id: string }[]>`
      INSERT INTO geofences (name, geom, h3_resolution, h3_covering)
      VALUES ('JFK', ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(JFK)}), 4326), ${covering.resolution},
              ${covering.cells.map((c) => cellToBigInt(c).toString())}::bigint[])
      RETURNING id`;
    const [r] = await db.sql<{ id: string }[]>`
      INSERT INTO rules (name, geofence_id, entity_type, severity, channels)
      VALUES ('Aircraft at JFK', ${g?.id as string}, 'aircraft', 'critical', '{log,webhook}')
      RETURNING id`;
    ruleId = r?.id as string;
    for (const [name, type] of [
      ["dal", "aircraft"],
      ["ship", "vessel"],
    ] as const) {
      const [e] = await db.sql<{ id: string }[]>`
        INSERT INTO entities (external_id, source, entity_type, callsign)
        VALUES (${name}, 'test', ${type}, ${name === "dal" ? "DAL1234" : null}) RETURNING id`;
      entities[name] = e?.id as string;
    }
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("fires nothing while the aircraft is outside", async () => {
    await at("dal", OUTSIDE);
    expect(await evaluate()).toMatchObject({ rules: 1, entered: 0, inside: 0 });
  });

  it("fires once when it enters, with a readable message, notified and published", async () => {
    await at("dal", INSIDE);
    expect(await evaluate()).toMatchObject({ entered: 1, inside: 1 });
    const [alert] = await db.sql`SELECT * FROM alerts`;
    expect(alert).toMatchObject({
      rule_id: ruleId,
      entity_id: entities["dal"],
      severity: "critical",
      message: "DAL1234 entered JFK",
    });
    expect(notified).toHaveLength(1);
    expect(notified[0]?.channels).toEqual(["log", "webhook"]);
    expect(published.map((a) => a.message)).toEqual(["DAL1234 entered JFK"]);
  });

  it("fires nothing more while it stays inside", async () => {
    await at("dal", { lat: 40.65, lon: -73.79 });
    expect(await evaluate()).toMatchObject({ entered: 0, inside: 1, exited: 0 });
  });

  it("fires again after it leaves and comes back", async () => {
    await at("dal", OUTSIDE);
    expect(await evaluate()).toMatchObject({ entered: 0, exited: 1 });
    await at("dal", INSIDE);
    expect(await evaluate()).toMatchObject({ entered: 1 });
    const [row] = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM alerts`;
    expect(row?.n).toBe(2);
  });

  it("ignores entities of another type", async () => {
    await at("ship", INSIDE);
    expect(await evaluate()).toMatchObject({ entered: 0, inside: 1 });
  });

  it("forgets presence when the rule is paused, and alerts again when resumed", async () => {
    await db.sql`UPDATE rules SET active = false`;
    expect(await evaluate()).toMatchObject({ rules: 0 });
    const [p] = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rule_presence`;
    expect(p?.n).toBe(0);
    await db.sql`UPDATE rules SET active = true`;
    expect(await evaluate()).toMatchObject({ entered: 1 });
  });
});
