/** PostHog's recommended defaults as of this date, as its TanStack Start guide sets them. */
export const POSTHOG_DEFAULTS = "2026-05-30";

/** An environment name such as `production`: lowercase letters, digits and dashes. */
export const ENVIRONMENT_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/** The most distinct caught errors one tab reports, so a broken build cannot flood error tracking. */
export const MAX_ERROR_REPORTS = 20;

/** The console levels the browser sends to PostHog Logs. Logs and info messages stay on the device. */
export const BROWSER_LOG_LEVELS: readonly string[] = ["warn", "error", "fatal"];

/**
 * PostHog writes its own warnings to the console, such as its toolbar failing to load for a signed
 * in admin. They say nothing about Hexlode, so they stay out of the logs.
 */
export const POSTHOG_MESSAGE = /^\[PostHog/;
