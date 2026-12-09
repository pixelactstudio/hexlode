/**
 * Error reports, logs and performance tracing, set up as Sentry's TanStack Start guide shows but
 * started from the settings the server hands the page. Sentry runs without personal data or
 * replay; file names are removed from messages, exceptions, breadcrumbs and logs before sending,
 * and the part after the `#` from every URL in errors, traces, breadcrumbs and logs.
 */
import type * as SentryTypes from "@sentry/tanstackstart-react";
import type { AnyRouter } from "@tanstack/react-router";

import { TRACES_SAMPLE_RATE } from "#/features/usage/constants";
import { scrubSentryEvent, scrubSentryLog, scrubText, stripUrlFragments } from "#/features/usage/scrub";
import type { PublicConfig } from "#/features/usage/types";

type SentryModule = typeof SentryTypes;

/**
 * PostHog writes its own warnings to the console, such as its toolbar failing to load for a signed
 * in admin. They say nothing about Hexlode, so they stay out of Sentry's logs.
 */
const POSTHOG_MESSAGE = /^\[PostHog/;

let started = false;
let markReady: (sentry: SentryModule | undefined) => void = () => {};
/** Settles once Sentry has started, or with nothing when it is off or blocked. */
const ready = new Promise<SentryModule | undefined>((resolve) => {
  markReady = resolve;
});

export async function startErrorReporting(config: PublicConfig) {
  if (started || typeof window === "undefined") return;
  started = true;
  const dsn = config.sentryDsn;
  if (!dsn) return markReady(undefined);
  let Sentry: SentryModule;
  try {
    Sentry = await import("@sentry/tanstackstart-react");
  } catch {
    // A content blocker stopped Sentry. The app works the same without error reports.
    return markReady(undefined);
  }
  Sentry.init({
    dsn,
    release: config.appVersion,
    environment: config.environment ?? (import.meta.env?.PROD ? "production" : "development"),
    sendDefaultPii: false,
    enableLogs: true,
    tracesSampleRate: TRACES_SAMPLE_RATE,
    integrations: [Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })],
    // A pipeline link carries the whole pipeline after the `#`, so every URL loses that part.
    beforeSend: (event) => scrubSentryEvent(stripUrlFragments(event)),
    beforeSendTransaction: (event) => stripUrlFragments(event),
    beforeSendLog: (log) =>
      typeof log.message === "string" && POSTHOG_MESSAGE.test(log.message)
        ? null
        : scrubSentryLog(stripUrlFragments(log)),
    beforeBreadcrumb: (breadcrumb) => {
      if (breadcrumb.category === "console" || breadcrumb.category?.startsWith("ui.")) return null;
      const stripped = stripUrlFragments(breadcrumb);
      return stripped.message ? { ...stripped, message: scrubText(stripped.message) } : stripped;
    },
  });
  markReady(Sentry);
}

/** Traces page loads and navigations by route once Sentry has started in the browser. */
export async function traceRouter(router: AnyRouter) {
  if (router.isServer) return;
  const Sentry = await ready;
  Sentry?.addIntegration(Sentry.tanstackRouterBrowserTracingIntegration(router));
}
