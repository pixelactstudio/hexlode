/**
 * The only way the app sends product analytics, error tracking and logs. PostHog starts as its
 * TanStack Start guide shows, in cookieless mode and without person profiles. It captures
 * pageviews, page leaves, clicks, heatmaps and web vitals by itself, with element text and
 * attributes masked because file names are shown on screen. Session replay stays off. Unhandled
 * errors and rejections go to error tracking, and console warnings and errors to PostHog Logs, both
 * with file names and paths removed. Errors the app or its workers catch are sent with
 * `reportError`. The app's own events are checked against their schema before they are sent, and
 * every URL loses the part after its `#`, where pipeline links live.
 */
import { DEFAULT_POSTHOG_HOST, MAX_ERROR_REPORTS, POSTHOG_DEFAULTS } from "#/features/usage/constants";
import { type AnalyticsEventName, EVENTS, type EventProperties } from "#/features/usage/events";
import { type CapturedEvent, scrubBrowserLog, scrubExceptionEvent, stripUrlFragments } from "#/features/usage/scrub";
import type { ErrorContext, PublicConfig } from "#/features/usage/types";
import { localStore } from "#/lib/browser-storage";

export interface PostHogLike {
  init: (key: string, options: Record<string, unknown>) => unknown;
  capture: (event: string, properties: Record<string, unknown>) => unknown;
  register: (properties: Record<string, unknown>) => unknown;
  captureException: (error: Error, properties: Record<string, unknown>) => unknown;
}

export const POSTHOG_OPTIONS = {
  defaults: POSTHOG_DEFAULTS,
  cookieless_mode: "always",
  person_profiles: "never",
  mask_all_text: true,
  mask_all_element_attributes: true,
  capture_heatmaps: true,
  capture_performance: { web_vitals: true },
  // Console errors reach PostHog Logs below, so only uncaught errors become exceptions.
  capture_exceptions: {
    capture_unhandled_errors: true,
    capture_unhandled_rejections: true,
    capture_console_errors: false,
  },
  logs: { captureConsoleLogs: true, beforeSend: scrubBrowserLog },
  disable_session_recording: true,
  // A pipeline link carries the whole pipeline after the `#`, so no URL PostHog sends keeps it.
  disable_capture_url_hashes: true,
  // Exceptions lose file names and paths from their messages, as logs do in scrubBrowserLog.
  before_send: (event: CapturedEvent | null) => (event ? scrubExceptionEvent(stripUrlFragments(event)) : null),
} as const;

export interface AnalyticsOptions {
  key?: string;
  host?: string;
  appVersion?: string;
  environment?: string;
  posthog: PostHogLike;
  /** The browser blocks storage, so PostHog is told to keep nothing outside memory. */
  storageBlocked?: boolean;
}

export function createAnalytics(options: AnalyticsOptions) {
  const { key, host, appVersion, environment, posthog, storageBlocked } = options;
  const enabled = Boolean(key);
  if (key) {
    posthog.init(key, {
      ...POSTHOG_OPTIONS,
      api_host: host || DEFAULT_POSTHOG_HOST,
      ...(storageBlocked ? { persistence: "memory", disable_persistence: true } : {}),
    });
    // PostHog's test account filter hides every environment but production from dashboards.
    const labels = { app_version: appVersion, environment };
    const defined = Object.fromEntries(Object.entries(labels).filter(([, value]) => value));
    if (Object.keys(defined).length > 0) posthog.register(defined);
  }
  return {
    track<E extends AnalyticsEventName>(event: E, properties: EventProperties<E>) {
      if (!enabled) return;
      const parsed = EVENTS[event].properties.safeParse(properties);
      if (!parsed.success) {
        if (import.meta.env?.DEV) console.warn(`Analytics event ${event} was not sent: invalid properties.`);
        return;
      }
      posthog.capture(event, parsed.data as Record<string, unknown>);
    },
    report(error: Error, context: ErrorContext) {
      if (enabled) posthog.captureException(error, { ...context });
    },
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;

let instance: Analytics | undefined;
let starting: Promise<void> | undefined;
/** What was asked for while PostHog was still loading. */
const queued: ((analytics: Analytics) => void)[] = [];
/** The errors already reported in this tab, so a failing batch or preview reports each once. */
const reported = new Set<string>();

function send(call: (analytics: Analytics) => void) {
  if (instance) call(instance);
  else if (typeof window !== "undefined" && queued.length < 50) queued.push(call);
}

/** Starts analytics once, in the browser. Without a PostHog key it does nothing. */
export function startAnalytics(config: PublicConfig) {
  if (typeof window === "undefined") return Promise.resolve();
  starting ??= (async () => {
    const key = config.posthogKey;
    if (key) {
      try {
        const { default: posthog } = await import("posthog-js");
        instance = createAnalytics({
          key,
          host: config.posthogHost,
          appVersion: config.appVersion,
          environment: config.environment,
          posthog: posthog as unknown as PostHogLike,
          storageBlocked: !localStore(),
        });
      } catch {
        // A content blocker stopped PostHog. The app works the same without analytics.
      }
    }
    for (const call of queued.splice(0)) if (instance) call(instance);
  })();
  return starting;
}

export function track<E extends AnalyticsEventName>(event: E, properties: EventProperties<E>) {
  send((analytics) => analytics.track(event, properties));
}

/** An `Error` from whatever was thrown, or from the facts a worker sent about it. */
function asError(reason: unknown) {
  if (reason instanceof Error) return reason;
  const { name, message, stack } = (typeof reason === "object" && reason !== null ? reason : {}) as Partial<Error>;
  const error = new Error(message ?? String(reason));
  if (name) error.name = name;
  // Without the thrower's stack, the one made here would point at this function.
  error.stack = stack;
  return error;
}

/**
 * Sends an error the app caught to error tracking. Uncaught errors and rejections are sent without
 * it. File names and paths are removed from the message before it leaves.
 */
export function reportError(reason: unknown, context: ErrorContext) {
  const error = asError(reason);
  const key = [context.source, context.nodeType, error.name, error.message].join("\n");
  if (reported.has(key) || reported.size >= MAX_ERROR_REPORTS) return;
  reported.add(key);
  send((analytics) => analytics.report(error, context));
}
