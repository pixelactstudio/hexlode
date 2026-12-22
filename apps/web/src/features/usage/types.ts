/**
 * The analytics and error tracking settings the browser needs. They are public: the PostHog project
 * key only allows sending events. The server reads them from its environment on each page load, so
 * a deployment changes them without a new image.
 */
export interface PublicConfig {
  posthogKey?: string;
  posthogHost?: string;
  /** The running image's version, from `HEXLODE_VERSION`. Labels events and error reports. */
  appVersion?: string;
  /**
   * `production` or `development`, from `HEXLODE_ENVIRONMENT`. PostHog labels events, exceptions and
   * logs with it, so local runs stay out of production numbers.
   */
  environment?: string;
}
