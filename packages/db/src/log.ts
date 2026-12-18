/**
 * Structured logging for the migrator: one JSON object per line, so a
 * migration run reads the same in a terminal, in CI and in a log pipeline.
 * Plan 06 swaps this for `@idrisi/telemetry`; the call sites stay the same.
 */
export type LogLevel = "info" | "warn" | "error";

export interface LogRecord {
  readonly level: LogLevel;
  readonly msg: string;
  readonly [field: string]: unknown;
}

export type Logger = (record: LogRecord) => void;

/** Writes each record as one JSON line (with a timestamp) to stdout, errors to stderr. */
export const jsonLogger: Logger = (record) => {
  const line = JSON.stringify({ time: new Date().toISOString(), service: "idrisi-db", ...record });
  if (record.level === "error") process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
};

/** Discards every record (the default when a caller passes no logger). */
export const silentLogger: Logger = () => {};
