import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { context, trace } from "@opentelemetry/api";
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

describe("trace ids on log lines", () => {
  const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
  const SPAN = "00f067aa0ba902b7";

  it("adds the active span's trace_id and span_id, and nothing outside a span", () => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    try {
      const lines: string[] = [];
      const log = createJsonLogger("idrisi-test", { write: (line) => lines.push(line) });
      log({ level: "info", msg: "outside" });
      const span = trace.wrapSpanContext({ traceId: TRACE, spanId: SPAN, traceFlags: 1 });
      context.with(trace.setSpan(context.active(), span), () => {
        log({ level: "info", msg: "inside" });
      });
      const [outside, inside] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(outside).not.toHaveProperty("trace_id");
      expect(inside).toMatchObject({ msg: "inside", trace_id: TRACE, span_id: SPAN });
    } finally {
      context.disable();
    }
  });
});
