import { afterEach, describe, expect, it, vi } from "vitest";

import { createJsonLogger, teeLog, writeToStdio } from "../log.js";

afterEach(() => vi.restoreAllMocks());

describe("teeLog", () => {
  it("is plain stdio without a second sink", () => {
    expect(teeLog(null)).toBe(writeToStdio);
  });

  it("writes each line to stdio and, newline-delimited, to the second sink", () => {
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const sent: string[] = [];
    const log = createJsonLogger("idrisi-test", {
      write: teeLog({ write: (chunk: string) => sent.push(chunk) }),
    });
    log({ level: "info", msg: "hello", cell: 1n });
    log({ level: "error", msg: "boom" });
    expect(out).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    expect(sent.every((line) => line.endsWith("\n"))).toBe(true);
    expect(JSON.parse(sent[0] ?? "")).toMatchObject({
      service: "idrisi-test",
      level: "info",
      msg: "hello",
      cell: "1",
    });
  });
});
