/** PostHog's US ingestion host, used when no host is set. */
export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/** PostHog's OTLP/HTTP logs endpoint, under the ingestion host. */
export const LOGS_PATH = "/i/v1/logs";

/** An environment name such as `production`: lowercase letters, digits and dashes. */
export const ENVIRONMENT_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** Log records held while PostHog is slow or away. Newer records are dropped past it. */
export const LOG_QUEUE_MAX = 1_000;

/** Log records in one request. A full batch is sent at once. */
export const LOG_BATCH_MAX = 100;

/** How often queued log records are sent. */
export const LOG_FLUSH_INTERVAL_MS = 5_000;

/** A log body longer than this is cut. */
export const LOG_BODY_MAX_CHARS = 8_192;

/** Attributes kept on one log record. */
export const LOG_ATTRIBUTES_MAX = 32;

/** A text attribute longer than this is cut. */
export const LOG_ATTRIBUTE_VALUE_MAX_CHARS = 1_024;

/** How long one request to PostHog may take, for logs and exceptions alike. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** Exceptions held while PostHog is slow or away. Newer ones are dropped past it. */
export const EXCEPTION_QUEUE_MAX = 100;

/** Exceptions in one request. */
export const EXCEPTION_BATCH_MAX = 20;

/** How often queued exceptions are sent. */
export const EXCEPTION_FLUSH_INTERVAL_MS = 5_000;

/** How long shutdown waits for the last logs and exceptions to leave. */
export const SHUTDOWN_FLUSH_TIMEOUT_MS = 5_000;

/** How deep the chain of causes is followed when looking for a client disconnect. */
export const CAUSE_DEPTH_MAX = 5;

/** PostHog's SDKs write their own warnings with this prefix. They stay out of the logs. */
export const POSTHOG_MESSAGE = /^\[PostHog/;
