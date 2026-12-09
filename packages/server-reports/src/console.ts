/**
 * Copies what a server writes to its console into log records, as Dokploy's log view shows it.
 * Each method still prints as before. PostHog's own messages, and anything printed while a record
 * is being forwarded, stay out, so a failing sender cannot feed itself.
 */
import { format } from "node:util";

import { POSTHOG_MESSAGE } from "./constants";
import type { LogLevel, LogRecord } from "./types";

type ConsoleMethod = (...args: unknown[]) => void;

export interface ConsoleLike {
  log: ConsoleMethod;
  info: ConsoleMethod;
  warn: ConsoleMethod;
  error: ConsoleMethod;
}

export interface ForwardConsoleOptions {
  /** Rewrites each body before it is forwarded, such as removing file names. */
  scrub?: (text: string) => string;
}

const LEVELS: Record<keyof ConsoleLike, LogLevel> = {
  log: "info",
  info: "info",
  warn: "warn",
  error: "error",
};

/** Starts forwarding. Returns a function that puts the console back. */
export function forwardConsole(
  target: ConsoleLike,
  forward: (record: LogRecord) => void,
  options: ForwardConsoleOptions = {},
): () => void {
  const scrub = options.scrub ?? ((text: string) => text);
  const originals = new Map<keyof ConsoleLike, ConsoleMethod>();
  let forwarding = false;

  for (const method of Object.keys(LEVELS) as (keyof ConsoleLike)[]) {
    const original = target[method];
    originals.set(method, original);
    target[method] = (...args: unknown[]) => {
      original.apply(target, args);
      if (forwarding || args.length === 0) return;
      forwarding = true;
      try {
        const body = format(...args);
        if (!POSTHOG_MESSAGE.test(body)) {
          forward({ level: LEVELS[method], body: scrub(body), attributes: { "log.source": `console.${method}` } });
        }
      } catch {
        // Forwarding must never break the code that printed.
      } finally {
        forwarding = false;
      }
    };
  }

  return () => {
    for (const [method, original] of originals) target[method] = original;
  };
}
