/**
 * Structured logs, one JSON object per line. Callers pass only names, codes, ids, counts and timings:
 * never request bodies, headers, query strings, credentials or error messages, which can echo input.
 * The same records also go to PostHog Logs when a forwarder is given.
 */
import type { LogRecord } from "@hexlode/server-reports";

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
}

const STACK_FRAME_LIMIT = 8;

type Level = "info" | "warn" | "error";

function write(level: Level, event: string, fields: LogFields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
  if (level === "info") process.stdout.write(`${line}\n`);
  else process.stderr.write(`${line}\n`);
}

/** A logger that writes to stdout and stderr, and hands every record to `forward` as well. */
export function createLogger(forward?: (record: LogRecord) => void): Logger {
  const log = (level: Level, event: string, fields: LogFields = {}) => {
    write(level, event, fields);
    try {
      forward?.({ level, body: event, attributes: fields });
    } catch {
      // A failing forwarder never stops the line from being written or the request from finishing.
    }
  };
  return {
    info: (event, fields) => log("info", event, fields),
    warn: (event, fields) => log("warn", event, fields),
    error: (event, fields) => log("error", event, fields),
  };
}

/** Writes to stdout and stderr only. The server entry builds one that also ships to PostHog. */
export const logger: Logger = createLogger();

/** A logger that drops everything, for tests. */
export const silentLogger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * What a log may say about an error: its class, its code and where it was thrown. The message is
 * left out, because drivers and libraries put parameters and input in it.
 */
export function describeError(error: unknown): LogFields {
  if (!(error instanceof Error)) return { errorName: typeof error };
  const code = (error as { code?: unknown }).code;
  const frames = (error.stack ?? "")
    .split("\n")
    .slice(1)
    .map((frame) => frame.trim())
    .filter((frame) => frame.startsWith("at "))
    .slice(0, STACK_FRAME_LIMIT)
    .join(" | ");
  return {
    errorName: error.name,
    errorCode: typeof code === "string" || typeof code === "number" ? code : undefined,
    errorStack: frames,
  };
}
