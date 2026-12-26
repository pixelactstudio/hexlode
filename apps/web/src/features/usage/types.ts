import type { SURFACES } from "#/features/usage/events";

/** Where a caught error came from. It holds no text the user typed and no file names. */
export interface ErrorContext {
  source: "run" | "item" | "worker" | "preview" | "render";
  surface?: (typeof SURFACES)[number];
  nodeType?: string;
}

/**
 * The analytics and error tracking settings the browser needs, fixed when the site is built. They
 * are public: the PostHog project key only allows sending events.
 */
export interface PublicConfig {
  posthogKey?: string;
  posthogHost?: string;
  /** The build's version. Labels events and error reports, and names its source maps. */
  appVersion?: string;
  /**
   * `production`, `preview` or `development`. PostHog labels events and exceptions with it, so
   * previews and local runs stay out of production numbers.
   */
  environment?: string;
}
