/**
 * Removes file names and paths from text before it leaves the device in an error report.
 */
const EXTENSIONS = "jpe?g|jfif|png|webp|avif|jxl|qoi|heic|heif|gif|bmp|tiff?|svg|hexlode|zip|json|txt|pdf";
const PATH = /(?:[a-z]:)?(?:[\\/][^\\/\s"'<>|]+){2,}/gi;
const QUOTED_FILE = new RegExp(`(["'])[^"'\\n]*\\.(?:${EXTENSIONS})\\1`, "gi");
const FILE = new RegExp(`[^\\s"'<>|/\\\\]+\\.(?:${EXTENSIONS})\\b`, "gi");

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

interface SentryLikeEvent {
  message?: string;
  exception?: { values?: { type?: string; value?: string }[] };
  breadcrumbs?: { message?: string }[];
  user?: unknown;
  request?: unknown;
}

export function scrubSentryEvent<T extends SentryLikeEvent>(event: T): T {
  const scrubbed: T = { ...event };
  delete scrubbed.user;
  delete scrubbed.request;
  if (event.message) scrubbed.message = scrubText(event.message);
  if (event.exception?.values) {
    scrubbed.exception = {
      ...event.exception,
      values: event.exception.values.map((value) => ({
        ...value,
        ...(value.value ? { value: scrubText(value.value) } : {}),
      })),
    };
  }
  if (event.breadcrumbs) {
    scrubbed.breadcrumbs = event.breadcrumbs.map((crumb) => ({
      ...crumb,
      ...(crumb.message ? { message: scrubText(crumb.message) } : {}),
    }));
  }
  return scrubbed;
}

interface SentryLikeLog {
  message?: unknown;
  attributes?: Record<string, unknown>;
}

/** Logs carry console arguments as attributes, so both the message and the attributes are scrubbed. */
export function scrubSentryLog<T extends SentryLikeLog>(log: T): T {
  const scrubbed: T = { ...log };
  if (typeof log.message === "string") scrubbed.message = scrubText(log.message);
  if (log.attributes) {
    scrubbed.attributes = Object.fromEntries(
      Object.entries(log.attributes).map(([key, value]) => [key, typeof value === "string" ? scrubText(value) : value]),
    );
  }
  return scrubbed;
}
