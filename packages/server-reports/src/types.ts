export type LogLevel = "debug" | "info" | "warn" | "error";

/** Attribute values a log record keeps. Anything else is left out. */
export type LogAttributes = Record<string, string | number | boolean | null | undefined>;

export interface LogRecord {
  level: LogLevel;
  body: string;
  attributes?: LogAttributes;
}

/** Where reports go and how they are labelled. Without a key, nothing is sent. */
export interface ServerReportsSettings {
  /** The PostHog project key, the same public key the browser uses. */
  key?: string;
  /** The PostHog ingestion host, such as `https://eu.i.posthog.com`. */
  host?: string;
  /** The service the reports come from, such as `hexlode-api`. */
  service: string;
  /** The running image's version or revision. */
  version?: string;
  /** `production` or `development`. */
  environment?: string;
}

/** Properties added to one exception: ids, routes, statuses and codes only. */
export type ExceptionProperties = Record<string, string | number | boolean | null | undefined>;
