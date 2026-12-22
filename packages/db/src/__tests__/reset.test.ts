import { afterAll, describe, expect, it } from "vitest";

import { connect } from "../connection.js";
import { readMigrations } from "../files.js";
import { ResetRefusedError, resetDatabase } from "../reset.js";
import { testDatabaseUrl, uniqueSchemaName } from "../testing.js";

describe("resetDatabase refusals (no database needed)", () => {
  it("refuses a non-local host without force", async () => {
    await expect(resetDatabase("postgres://u:p@db.example.com:5432/idrisi")).rejects.toThrow(
      ResetRefusedError,
    );
  });

  it.each(["postgres", "template1", ""])("refuses the database %j", async (name) => {
    await expect(
      resetDatabase(`postgres://u:p@localhost:5432/${name}`, { force: true }),
    ).rejects.toThrow(ResetRefusedError);
  });
});

const url = testDatabaseUrl();

// A real "fresh database → migrate": reset creates a brand-new database,
// so this proves the migrations work with nothing but the server underneath.
describe.skipIf(!url)("resetDatabase on a throwaway database", { timeout: 60_000 }, () => {
  const database = uniqueSchemaName("idrisi_reset");
  const target = new URL(url ?? "postgres://localhost/x");
  target.pathname = `/${database}`;

  afterAll(async () => {
    const admin = new URL(target);
    admin.pathname = "/postgres";
    const sql = connect(admin.toString());
    await sql`DROP DATABASE IF EXISTS ${sql(database)} WITH (FORCE)`;
    await sql.end();
  });

  it("creates the database, migrates it, and can do it again", async () => {
    const first = await resetDatabase(target.toString());
    const versions = (await readMigrations()).map((f) => f.version);
    expect(first.applied.map((m) => m.version)).toEqual(versions);

    const sql = connect(target.toString());
    try {
      await sql`INSERT INTO entities (external_id, source, entity_type) VALUES ('abc123', 'opensky', 'aircraft')`;
    } finally {
      await sql.end();
    }

    // Reset again: the row is gone and the schema is back.
    const second = await resetDatabase(target.toString());
    expect(second.applied).toHaveLength(versions.length);
    const check = connect(target.toString());
    try {
      const [row] = await check<{ n: bigint }[]>`SELECT count(*) AS n FROM entities`;
      expect(row?.n).toBe(0n);
      const [hyper] = await check`
        SELECT 1 FROM timescaledb_information.hypertables WHERE hypertable_name = 'tracks'`;
      expect(hyper).toBeDefined();
    } finally {
      await check.end();
    }
  });
});
