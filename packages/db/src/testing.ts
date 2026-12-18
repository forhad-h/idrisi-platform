/**
 * Test helpers for code that needs the real schema: each test file gets a
 * throwaway schema, migrated with the real migrations, and drops it after.
 *
 *   const db = await createTestSchema(testDatabaseUrl());
 *   ...
 *   await db.drop();
 *
 * Database tests run only when `TEST_DATABASE_URL` is set (CI sets it; locally
 * `make infra/up` and export the dev URL). Without it they are skipped.
 */
import { randomBytes } from "node:crypto";

import { connect, type Sql } from "./connection.js";
import { migrate, type MigrateResult } from "./migrate.js";

/** `TEST_DATABASE_URL`, or undefined when database tests should be skipped. */
export function testDatabaseUrl(): string | undefined {
  return process.env["TEST_DATABASE_URL"]?.trim() || undefined;
}

/** A unique, valid schema name such as `test_migrate_1a2b3c4d`. */
export function uniqueSchemaName(prefix = "test"): string {
  return `${prefix}_${randomBytes(4).toString("hex")}`.toLowerCase();
}

export interface TestSchema {
  readonly schema: string;
  /** Connection whose `search_path` is the test schema, then `public`. */
  readonly sql: Sql;
  readonly migration: MigrateResult;
  /** Drops the schema (and its hypertable chunks) and closes the connection. */
  drop(): Promise<void>;
}

/** Creates a schema, migrates it, and returns a connection scoped to it. */
export async function createTestSchema(url: string, prefix = "test"): Promise<TestSchema> {
  const schema = uniqueSchemaName(prefix);
  const admin = connect(url);
  let migration: MigrateResult;
  try {
    migration = await migrate(admin, { schema });
  } finally {
    await admin.end();
  }
  const sql = connect(url, { max: 4, searchPath: [schema, "public"] });
  return {
    schema,
    sql,
    migration,
    async drop() {
      try {
        await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      } finally {
        await sql.end();
      }
    },
  };
}
