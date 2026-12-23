/**
 * Plan 16 part 1 against a throwaway, migrated schema: audited calls write a
 * hash chain that verifies; the table refuses UPDATE and DELETE; tampering
 * shows up; each role sees only what its clearance allows. Runs when
 * TEST_DATABASE_URL is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestSchema, testDatabaseUrl, type TestSchema } from "@idrisi/db/testing";

import { verifyAuditLog } from "../../audit/log.js";
import { createDbPool, type DbPool } from "../../db/client.js";
import { buildServer } from "../../server.js";

const url = testDatabaseUrl();
type App = Awaited<ReturnType<typeof buildServer>>;

describe.skipIf(!url)("audit log + classification (throwaway schema)", { timeout: 60_000 }, () => {
  let schema: TestSchema;
  let pool: DbPool;
  let app: App;
  const ids: Record<string, string> = {};

  async function call<T>(path: string, role?: string, input?: unknown) {
    const query = input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.inject({
      method: "GET",
      url: `/trpc/${path}${query}`,
      headers: role ? { "x-idrisi-role": role, "x-idrisi-actor": `${role}-1` } : {},
    });
    const body = res.json() as { result?: { data: T } };
    return { status: res.statusCode, data: body.result?.data as T };
  }

  beforeAll(async () => {
    schema = await createTestSchema(url ?? "", "test_api_audit");
    pool = createDbPool({
      connectionString: url ?? "",
      max: 3,
      searchPath: [schema.schema, "public"],
    });
    app = await buildServer({
      db: pool,
      logLevel: false,
      viewers: { defaultRole: "analyst", devRoleSwitcher: true },
    });
    for (const [externalId, classification] of [
      ["open1", "UNCLASSIFIED"],
      ["secret1", "SECRET"],
    ] as const) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO entities (external_id, source, entity_type, classification)
         VALUES ($1, 'opensky', 'aircraft', $2) RETURNING id`,
        [externalId, classification],
      );
      ids[externalId] = rows[0]?.id as string;
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await schema?.drop();
  });

  it("hides SECRET entities from an analyst and shows them to an operator", async () => {
    const analyst = await call<{ external_id: string }[]>("entities.list", "analyst");
    expect(analyst.data.map((e) => e.external_id)).toEqual(["open1"]);
    const operator = await call<{ external_id: string }[]>("entities.list", "operator");
    expect(operator.data.map((e) => e.external_id).sort()).toEqual(["open1", "secret1"]);

    expect((await call("entities.byId", "analyst", { id: ids["secret1"] })).status).toBe(404);
    expect((await call("entities.byId", "operator", { id: ids["secret1"] })).status).toBe(200);
  });

  it("writes one chained audit row per entity view, with its outcome", async () => {
    await call("entities.byId", "analyst", { id: ids["open1"] });
    const { rows } = await pool.query<{ action: string; outcome: string; role: string }>(
      "SELECT action, outcome, role FROM audit_log ORDER BY seq",
    );
    expect(rows).toEqual([
      { action: "view_entity", outcome: "denied", role: "analyst" },
      { action: "view_entity", outcome: "ok", role: "operator" },
      { action: "view_entity", outcome: "ok", role: "analyst" },
    ]);
    expect(await verifyAuditLog(pool)).toEqual({ ok: true, count: 3 });
  });

  it("lets auditors read and verify the log, and no one else", async () => {
    expect((await call("audit.verify", "analyst")).status).toBe(403);
    const verify = await call<{ ok: boolean; count: number }>("audit.verify", "auditor");
    expect(verify.data).toEqual({ ok: true, count: 4 }); // + the analyst's refused call
    const recent = await call<{ action: string }[]>("audit.recent", "admin", { limit: 2 });
    expect(recent.data.map((r) => r.action)).toEqual(["verify_audit_log", "verify_audit_log"]);
  });

  it("refuses UPDATE, DELETE and TRUNCATE on audit_log", async () => {
    await expect(pool.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(pool.query("UPDATE audit_log SET outcome = 'ok'")).rejects.toThrow(/append-only/);
    await expect(pool.query("TRUNCATE audit_log")).rejects.toThrow(/append-only/);
  });

  it("shows tampering by someone who gets past the trigger", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update_delete");
      await client.query(
        "UPDATE audit_log SET outcome = 'ok' WHERE seq = (SELECT min(seq) FROM audit_log)",
      );
      expect(await verifyAuditLog(client)).toEqual({
        ok: false,
        index: 0,
        reason: "hash_mismatch",
      });
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    expect((await verifyAuditLog(pool)).ok).toBe(true);
  });
});
