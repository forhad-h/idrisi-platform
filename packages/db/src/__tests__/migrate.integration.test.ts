import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { TABLE_COLUMNS } from "@idrisi/shared";

import { connect, type Sql } from "../connection.js";
import { checksumOf, readMigrations, type MigrationFile } from "../files.js";
import type { LogRecord } from "../log.js";
import { MIGRATIONS_TABLE, MigrationChecksumError, migrate } from "../migrate.js";
import { testDatabaseUrl, uniqueSchemaName } from "../testing.js";

const url = testDatabaseUrl();

function fakeMigration(version: string, name: string, sql: string): MigrationFile {
  return { version, name, fileName: `${version}-${name}.sql`, sql, checksum: checksumOf(sql) };
}

describe.skipIf(!url)("migrate (throwaway schema)", { timeout: 60_000 }, () => {
  let sql: Sql;
  const schemas: string[] = [];
  const newSchema = (prefix: string) => {
    const s = uniqueSchemaName(prefix);
    schemas.push(s);
    return s;
  };

  beforeAll(() => {
    sql = connect(url ?? "", { max: 4 });
  });
  afterEach(async () => {
    for (const s of schemas.splice(0)) await sql`DROP SCHEMA IF EXISTS ${sql(s)} CASCADE`;
  });
  afterAll(async () => {
    await sql.end();
  });

  const recorded = (schema: string) =>
    sql<{ version: string; name: string; checksum: string }[]>`
      SELECT version, name, checksum FROM ${sql(schema)}.${sql(MIGRATIONS_TABLE)} ORDER BY version`;

  it("creates the six core tables, the tracks hypertable and the migration record", async () => {
    const schema = newSchema("test_migrate");
    const logs: LogRecord[] = [];
    const result = await migrate(sql, { schema, log: (r) => logs.push(r) });

    expect(result.applied.map((m) => `${m.version}-${m.name}`)).toEqual([
      "0001-init",
      "0002-audit-log-hash-chain",
    ]);
    expect(result.alreadyApplied).toBe(0);

    const tables = await sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = ${schema} ORDER BY table_name`;
    expect(tables.map((t) => t.table_name)).toEqual(
      [
        "alerts",
        "audit_log",
        "entities",
        "geofences",
        "news_events",
        MIGRATIONS_TABLE,
        "tracks",
      ].sort(),
    );

    const [hypertable] = await sql<{ column_name: string }[]>`
      SELECT d.column_name FROM timescaledb_information.hypertables h
      JOIN timescaledb_information.dimensions d USING (hypertable_schema, hypertable_name)
      WHERE h.hypertable_schema = ${schema} AND h.hypertable_name = 'tracks'`;
    expect(hypertable?.column_name).toBe("ts");

    const files = await readMigrations();
    expect(await recorded(schema)).toEqual(
      files.map((f) => ({ version: f.version, name: f.name, checksum: f.checksum })),
    );

    // One structured line per applied migration.
    const applied = logs.filter((l) => l.msg === "migration applied");
    expect(applied).toHaveLength(2);
    for (const line of applied) {
      expect(line).toMatchObject({ level: "info", schema });
      expect(typeof line["duration_ms"]).toBe("number");
      expect(() => JSON.parse(JSON.stringify(line))).not.toThrow();
    }
  });

  it("matches the shared row types column for column (no drift)", async () => {
    const schema = newSchema("test_columns");
    await migrate(sql, { schema });
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      const rows = await sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = ${schema} AND table_name = ${table} ORDER BY ordinal_position`;
      expect(
        rows.map((r) => r.column_name),
        table,
      ).toEqual([...columns]);
    }
  });

  it("ends with audit_log exactly as README §8 (hash chain columns from 0002)", async () => {
    const schema = newSchema("test_audit");
    await migrate(sql, { schema });
    const cols = await sql<{ column_name: string; is_nullable: string; data_type: string }[]>`
      SELECT column_name, is_nullable, data_type FROM information_schema.columns
      WHERE table_schema = ${schema} AND table_name = 'audit_log' AND column_name IN ('prev_hash', 'hash')
      ORDER BY column_name`;
    expect(cols).toEqual([
      { column_name: "hash", is_nullable: "NO", data_type: "text" },
      { column_name: "prev_hash", is_nullable: "YES", data_type: "text" },
    ]);
  });

  it("is idempotent: a second run applies nothing and adds no rows", async () => {
    const schema = newSchema("test_idem");
    await migrate(sql, { schema });
    const before = await recorded(schema);

    const logs: LogRecord[] = [];
    const again = await migrate(sql, { schema, log: (r) => logs.push(r) });
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toBe(2);
    expect(await recorded(schema)).toEqual(before);
    expect(logs.filter((l) => l.msg === "migration applied")).toEqual([]);
  });

  it("serialises concurrent runs: each migration is applied exactly once", async () => {
    const schema = newSchema("test_concurrent");
    const other = connect(url ?? "", { max: 1 });
    try {
      const [a, b] = await Promise.all([migrate(sql, { schema }), migrate(other, { schema })]);
      expect([...a.applied, ...b.applied].map((m) => m.version).sort()).toEqual(["0001", "0002"]);
      expect(await recorded(schema)).toHaveLength(2);
    } finally {
      await other.end();
    }
  });

  it("refuses to run when an applied migration was edited", async () => {
    const schema = newSchema("test_drift");
    const files = [fakeMigration("0001", "one", "CREATE TABLE one (id int);")];
    await migrate(sql, { schema, migrations: files });

    const edited = [fakeMigration("0001", "one", "CREATE TABLE one (id bigint);")];
    await expect(migrate(sql, { schema, migrations: edited })).rejects.toThrow(
      MigrationChecksumError,
    );
  });

  it("rolls back a failing migration and keeps the ones before it", async () => {
    const schema = newSchema("test_fail");
    const files = [
      fakeMigration("0001", "good", "CREATE TABLE good (id int);"),
      fakeMigration("0002", "bad", "CREATE TABLE half_done (id int); SELECT no_such_function();"),
    ];
    await expect(migrate(sql, { schema, migrations: files })).rejects.toThrow(/no_such_function/);

    expect((await recorded(schema)).map((r) => r.version)).toEqual(["0001"]);
    const [halfDone] = await sql`
      SELECT 1 FROM information_schema.tables WHERE table_schema = ${schema} AND table_name = 'half_done'`;
    expect(halfDone).toBeUndefined();

    // Fixing the file and re-running picks up where it stopped.
    const fixed = [
      files[0] as MigrationFile,
      fakeMigration("0002", "bad", "CREATE TABLE half_done (id int);"),
    ];
    const retry = await migrate(sql, { schema, migrations: fixed });
    expect(retry.applied.map((m) => m.version)).toEqual(["0002"]);
  });

  it("rejects an unsafe schema name before touching the database", async () => {
    await expect(migrate(sql, { schema: 'x"; DROP TABLE y; --' })).rejects.toThrow(RangeError);
  });
});
