import { describe, expect, it } from "vitest";

import { DbConfigError, createDbPool, dbConfigFromEnv, typeParsers } from "../client.js";

describe("dbConfigFromEnv", () => {
  it("reads DATABASE_URL and DATABASE_POOL_MAX", () => {
    expect(
      dbConfigFromEnv({
        DATABASE_URL: "postgres://idrisi:idrisi@localhost:5432/idrisi",
        DATABASE_POOL_MAX: "4",
      }),
    ).toEqual({ connectionString: "postgres://idrisi:idrisi@localhost:5432/idrisi", max: 4 });
  });

  it("defaults the pool size to 10", () => {
    expect(dbConfigFromEnv({ DATABASE_URL: "postgresql://h/db" }).max).toBe(10);
  });

  it.each([
    [{}, /DATABASE_URL is not set/],
    [{ DATABASE_URL: "  " }, /DATABASE_URL is not set/],
    [{ DATABASE_URL: "mysql://h/db" }, /must start with postgres/],
    [{ DATABASE_URL: "postgres://h/db", DATABASE_POOL_MAX: "0" }, /positive integer/],
    [{ DATABASE_URL: "postgres://h/db", DATABASE_POOL_MAX: "2.5" }, /positive integer/],
    [{ DATABASE_URL: "postgres://h/db", DATABASE_POOL_MAX: "lots" }, /positive integer/],
  ])("rejects %j", (env, message) => {
    expect(() => dbConfigFromEnv(env)).toThrow(DbConfigError);
    expect(() => dbConfigFromEnv(env)).toThrow(message);
  });
});

describe("typeParsers", () => {
  it("parses int8 as bigint without losing precision", () => {
    const parse = typeParsers.getTypeParser(20, "text") as (v: string) => unknown;
    expect(parse("9223372036854775807")).toBe(9223372036854775807n);
  });

  it("leaves other types to pg's defaults", () => {
    const parseInt4 = typeParsers.getTypeParser(23, "text") as (v: string) => unknown;
    expect(parseInt4("42")).toBe(42);
  });
});

describe("createDbPool", () => {
  it("rejects an unsafe schema in searchPath", () => {
    expect(() =>
      createDbPool({ connectionString: "postgres://h/db", max: 1, searchPath: ["ok", "bad;drop"] }),
    ).toThrow(DbConfigError);
  });
});
