/**
 * Structured logging: one JSON object per line, so a run reads the same in a
 * terminal, in CI and in a log pipeline. The migrator and the worker share
 * it; Plan 06 added traces and metrics beside it (`bayt-al-hikma/telemetry`); the call sites stay the
 * same.
 */
import { isSpanContextValid, trace } from "@opentelemetry/api";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  readonly level: LogLevel;
  readonly msg: string;
  readonly [field: string]: unknown;
}

export type Logger = (record: LogRecord) => void;

const SEVERITY: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** True for the four level names, case-sensitive (`LOG_LEVEL` values). */
export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === "string" && Object.hasOwn(SEVERITY, value);
}

export interface JsonLoggerOptions {
  /** Records below this level are dropped. @default "info" */
  readonly minLevel?: LogLevel;
  /** Where a line goes; defaults to stdout, and stderr for errors. */
  readonly write?: (line: string, level: LogLevel) => void;
}

/** The default sink: stdout, and stderr for errors. */
export const writeToStdio = (line: string, level: LogLevel): void => {
  if (level === "error") process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
};

/**
 * Writes each line to stdio and to `extra` too (newline-delimited), e.g. an
 * OTLP log stream (`bayt-al-hikma/telemetry-node`'s OtlpLogStream) so the
 * lines also reach the Collector. Without `extra`, stdio only.
 */
export function teeLog(
  extra: { write(chunk: string): unknown } | null,
): (line: string, level: LogLevel) => void {
  if (!extra) return writeToStdio;
  return (line, level) => {
    writeToStdio(line, level);
    extra.write(`${line}\n`);
  };
}

/**
 * The active span's ids, for a log line written inside it (a worker job's
 * `withSpan`), so the telemetry backend links the line to its trace. Empty outside a
 * span or without telemetry.
 */
export function activeTraceFields(): { trace_id?: string; span_id?: string } {
  const sc = trace.getActiveSpan()?.spanContext();
  return sc && isSpanContextValid(sc) ? { trace_id: sc.traceId, span_id: sc.spanId } : {};
}

/**
 * A logger that writes each record as one JSON line with `time` and
 * `service` first, and the active span's `trace_id` and `span_id` when there
 * is one. `bigint` fields (H3 cells) are written as strings.
 */
export function createJsonLogger(service: string, options: JsonLoggerOptions = {}): Logger {
  const min = SEVERITY[options.minLevel ?? "info"];
  const write = options.write ?? writeToStdio;
  return (record) => {
    if (SEVERITY[record.level] < min) return;
    const line = JSON.stringify(
      { time: new Date().toISOString(), service, ...activeTraceFields(), ...record },
      (_k, v) => (typeof v === "bigint" ? v.toString() : (v as unknown)),
    );
    write(line, record.level);
  };
}

/** The migrator's logger (`service: "idrisi-db"`). */
export const jsonLogger: Logger = createJsonLogger("idrisi-db");

/** Discards every record (the default when a caller passes no logger). */
export const silentLogger: Logger = () => {};
