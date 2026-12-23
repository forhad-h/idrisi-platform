/**
 * `rules.*` and `alerts.*` over HTTP against a throwaway, migrated schema.
 * Runs when TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";
import type { AlertSummary, GeofenceSummary, RuleSummary } from "@idrisi/shared";

import { createDbPool, type DbPool } from "../../db/client.js";
import { buildServer } from "../../server.js";

const url = testDatabaseUrl();
type App = Awaited<ReturnType<typeof buildServer>>;

const BOX = {
  type: "Polygon",
  coordinates: [
    [
      [-73.83, 40.62],
      [-73.74, 40.62],
      [-73.74, 40.67],
      [-73.83, 40.67],
      [-73.83, 40.62],
    ],
  ],
};

describe.skipIf(!url)("rules + alerts API (throwaway schema)", { timeout: 60_000 }, () => {
  let schema: TestSchema;
  let pool: DbPool;
  let app: App;
  let geofence: GeofenceSummary;
  let rule: RuleSummary;
  let alertId: string;

  async function query<T>(path: string, input?: unknown) {
    const q = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.inject({ method: "GET", url: `/trpc/${path}${q}` });
    return {
      status: res.statusCode,
      data: (res.json() as { result?: { data: T } }).result?.data as T,
    };
  }
  async function mutate<T>(path: string, input: unknown) {
    const res = await app.inject({
      method: "POST",
      url: `/trpc/${path}`,
      payload: input as object,
    });
    return {
      status: res.statusCode,
      data: (res.json() as { result?: { data: T } }).result?.data as T,
    };
  }

  beforeAll(async () => {
    schema = await createTestSchema(url ?? "", "test_api_alerts");
    pool = createDbPool({
      connectionString: url ?? "",
      max: 2,
      searchPath: [schema.schema, "public"],
    });
    app = await buildServer({ db: pool, logLevel: false });
    geofence = (await mutate<GeofenceSummary>("geofences.create", { name: "JFK", geom: BOX })).data;
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await schema?.drop();
  });

  it("creates a rule with defaults, and refuses an unknown geofence", async () => {
    const created = await mutate<RuleSummary>("rules.create", {
      name: "Aircraft at JFK",
      geofenceId: geofence.id,
      entityType: "aircraft",
    });
    expect(created.status).toBe(200);
    rule = created.data;
    expect(rule).toMatchObject({
      geofence_id: geofence.id,
      entity_type: "aircraft",
      trigger: "enter",
      severity: "warning",
      channels: ["log"],
      active: true,
    });
    const unknown = await mutate("rules.create", {
      name: "x",
      geofenceId: "00000000-0000-4000-8000-000000000000",
    });
    expect(unknown.status).toBe(404);
  });

  it("lists and updates rules", async () => {
    const list = await query<RuleSummary[]>("rules.list", { geofenceId: geofence.id });
    expect(list.data.map((r) => r.id)).toEqual([rule.id]);
    const updated = await mutate<RuleSummary>("rules.update", {
      id: rule.id,
      severity: "critical",
      channels: ["log", "webhook"],
    });
    expect(updated.data).toMatchObject({ severity: "critical", channels: ["log", "webhook"] });
  });

  it("lists open alerts, counts them, and acknowledges one", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO alerts (rule_id, geofence_id, severity, message)
       VALUES ($1, $2, 'critical', 'DAL1234 entered JFK') RETURNING id`,
      [rule.id, geofence.id],
    );
    alertId = rows[0]?.id as string;
    expect((await query<{ count: number }>("alerts.unacknowledgedCount")).data.count).toBe(1);
    const open = await query<AlertSummary[]>("alerts.list", { unacknowledgedOnly: true });
    expect(open.data.map((a) => a.message)).toEqual(["DAL1234 entered JFK"]);

    const acked = await mutate<AlertSummary>("alerts.acknowledge", { id: alertId });
    expect(acked.data.acknowledged_at).not.toBeNull();
    // Acknowledging again keeps the first time.
    const again = await mutate<AlertSummary>("alerts.acknowledge", { id: alertId });
    expect(again.data.acknowledged_at).toBe(acked.data.acknowledged_at);
    expect((await query<{ count: number }>("alerts.unacknowledgedCount")).data.count).toBe(0);
    expect((await query<AlertSummary[]>("alerts.list")).data).toHaveLength(1);
  });

  it("deleting the geofence removes its rules but keeps the alert history", async () => {
    const deleted = await mutate("geofences.delete", { id: geofence.id });
    expect(deleted.status).toBe(200);
    expect((await query<RuleSummary[]>("rules.list")).data).toEqual([]);
    const [alert] = (await query<AlertSummary[]>("alerts.list")).data;
    expect(alert).toMatchObject({ id: alertId, rule_id: null, geofence_id: null });
  });
});
