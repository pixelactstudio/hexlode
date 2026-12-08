/**
 * The analytics and error report settings the browser needs. They are public: the PostHog project
 * key and the Sentry DSN only allow sending events. The server reads them from its environment on
 * each page load, so a deployment changes them without a new image.
 */
export interface PublicConfig {
  posthogKey?: string;
  posthogHost?: string;
  sentryDsn?: string;
  /** The running image's version, from `HEXLODE_VERSION`. Labels events and error reports. */
  appVersion?: string;
  /**
   * `production`, `staging` or `development`, from `HEXLODE_ENVIRONMENT`. Sentry files reports under
   * it and PostHog labels events with it, so staging stays out of production numbers.
   */
  environment?: string;
  /**
   * The Hexlode API's origin, from `VITE_API_URL`. Without it the Hub, accounts and sign-in are
   * hidden and the app never calls an API.
   */
  apiUrl?: string;
}
