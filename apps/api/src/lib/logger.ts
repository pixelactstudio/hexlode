/**
 * Structured logs, one JSON object per line. Callers pass only names, codes, ids, counts and timings:
 * never request bodies, headers, query strings, credentials or error messages, which can echo input.
 */
export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
}

const STACK_FRAME_LIMIT = 8;

function write(level: "info" | "warn" | "error", event: string, fields: LogFields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
  if (level === "info") process.stdout.write(`${line}\n`);
  else process.stderr.write(`${line}\n`);
}

export const logger: Logger = {
  info: (event, fields) => write("info", event, fields),
  warn: (event, fields) => write("warn", event, fields),
  error: (event, fields) => write("error", event, fields),
};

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
