import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { MigrationFileError, checksumOf, readMigrations } from "../files.js";

const dirs: string[] = [];
async function dirWith(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "idrisi-migrations-"));
  dirs.push(dir);
  for (const [name, contents] of Object.entries(files))
    await writeFile(path.join(dir, name), contents);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("readMigrations", () => {
  it("reads the package's migrations in version order", async () => {
    const migrations = await readMigrations();
    expect(migrations.map((m) => m.fileName)).toEqual([
      "0001-init.sql",
      "0002-audit-log-hash-chain.sql",
      "0003-classification-codes.sql",
      "0004-geofences.sql",
      "0005-rules.sql",
      "0006-audit-append-only.sql",
    ]);
    expect(migrations[0]).toMatchObject({ version: "0001", name: "init" });
    expect(migrations[1]).toMatchObject({ version: "0002", name: "audit-log-hash-chain" });
    for (const m of migrations) expect(m.checksum).toBe(checksumOf(m.sql));
  });

  it("orders lexically, not by creation, and ignores non-SQL files", async () => {
    const dir = await dirWith({
      "0010-later.sql": "SELECT 10;",
      "0002-second.sql": "SELECT 2;",
      "0001-first.sql": "SELECT 1;",
      "README.md": "notes",
    });
    expect((await readMigrations(dir)).map((m) => m.version)).toEqual(["0001", "0002", "0010"]);
  });

  it.each([
    ["1-short.sql"],
    ["0001_underscore.sql"],
    ["0001-Upper.sql"],
    ["0001-.sql"],
    ["init.sql"],
  ])("rejects the misnamed file %s", async (name) => {
    const dir = await dirWith({ [name]: "SELECT 1;" });
    await expect(readMigrations(dir)).rejects.toThrow(MigrationFileError);
  });

  it("rejects two files with the same version", async () => {
    const dir = await dirWith({ "0001-a.sql": "SELECT 1;", "0001-b.sql": "SELECT 2;" });
    await expect(readMigrations(dir)).rejects.toThrow(/share version 0001/);
  });

  it("rejects an empty file", async () => {
    const dir = await dirWith({ "0001-empty.sql": "  \n" });
    await expect(readMigrations(dir)).rejects.toThrow(/empty/);
  });
});

describe("checksumOf", () => {
  it("is a stable sha256 hex digest that changes with the content", () => {
    expect(checksumOf("SELECT 1;")).toMatch(/^[0-9a-f]{64}$/);
    expect(checksumOf("SELECT 1;")).toBe(checksumOf("SELECT 1;"));
    expect(checksumOf("SELECT 1;")).not.toBe(checksumOf("SELECT 2;"));
  });
});
