/**
 * Removes file names and paths from text before it leaves the device in an error report or log.
 */
import { BROWSER_LOG_LEVELS, POSTHOG_MESSAGE } from "#/features/usage/constants";

const EXTENSIONS = "jpe?g|jfif|png|webp|avif|jxl|qoi|heic|heif|gif|bmp|tiff?|svg|hexlode|zip|json|txt|pdf";
const PATH = /(?:[a-z]:)?(?:[\\/][^\\/\s"'<>|]+){2,}/gi;
const QUOTED_FILE = new RegExp(`(["'])[^"'\\n]*\\.(?:${EXTENSIONS})\\1`, "gi");
// A name can hold spaces, and nothing says where it starts, so the words before it on the same
// line go with it, back to a quote, a colon or a path.
const FILE = new RegExp(`[^\\s"'<>|:/\\\\][^"'<>|:/\\\\\\n]*\\.(?:${EXTENSIONS})\\b`, "gi");

export function scrubText(text: string) {
  return text.replace(PATH, "[path]").replace(QUOTED_FILE, "$1[file]$1").replace(FILE, "[file]");
}

/** A URL or a path, then its fragment: everything from the `#` to the next space or quote. */
const URL_FRAGMENT = /((?:[a-z][a-z\d+.-]*:\/\/|\/)[^\s#"'<>]*)#[^\s"'<>]*/gi;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Removes the part after the `#` from every URL and path in a report, keys included. A pipeline
 * link carries the whole pipeline there (ADR 0013), private settings included, and analytics and
 * error reports record the page address. Values other than strings, arrays and plain objects, such
 * as dates, are kept as they are.
 */
export function stripUrlFragments<T>(value: T): T {
  if (typeof value === "string") return value.replace(URL_FRAGMENT, "$1") as T;
  if (Array.isArray(value)) return value.map(stripUrlFragments) as T;
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [stripUrlFragments(key), stripUrlFragments(item)]),
  ) as T;
}

/** The part of a PostHog event the exception scrub reads. */
export interface CapturedEvent {
  event?: string;
  properties?: Record<string, unknown>;
}

/**
 * Removes file names and paths from a `$exception` event: from the message of every exception in
 * `$exception_list`, and from every property whose name says it holds a message. Stack frames keep
 * their script URLs, which PostHog needs to apply source maps. Other events pass unchanged.
 */
export function scrubExceptionEvent<T extends CapturedEvent>(event: T): T {
  if (event.event !== "$exception" || !event.properties) return event;
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event.properties)) {
    if (key === "$exception_list" && Array.isArray(value)) {
      properties[key] = value.map((entry: unknown) =>
        isPlainObject(entry) && typeof entry.value === "string" ? { ...entry, value: scrubText(entry.value) } : entry,
      );
    } else if (/message/i.test(key) && typeof value === "string") {
      properties[key] = scrubText(value);
    } else {
      properties[key] = value;
    }
  }
  return { ...event, properties };
}

/** The part of a PostHog log record the log scrub reads. */
interface CapturedLog {
  body: string;
  level?: string;
  attributes?: Record<string, unknown>;
}

/** Removes file names, paths and URL fragments from browser log text. */
function scrubLogText(text: string) {
  return scrubText(stripUrlFragments(text));
}

/**
 * Keeps console warnings and errors and drops the rest, PostHog's own messages included. What it
 * keeps loses file names, paths and URL fragments from its body and its text attributes, which
 * hold the console arguments.
 */
export function scrubBrowserLog<T extends CapturedLog>(log: T): T | null {
  if (!BROWSER_LOG_LEVELS.includes(log.level ?? "info") || POSTHOG_MESSAGE.test(log.body)) return null;
  const scrubbed: T = { ...log, body: scrubLogText(log.body) };
  if (log.attributes) {
    scrubbed.attributes = Object.fromEntries(
      Object.entries(log.attributes).map(([key, value]) => [
        key,
        typeof value === "string" ? scrubLogText(value) : value,
      ]),
    );
  }
  return scrubbed;
}
