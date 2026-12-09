import { createServerReports, type ServerReports, type ServerReportsOptions } from "@hexlode/server-reports";

import { REPORTS_SERVICE, WITHHELD_MESSAGE } from "../constants";
import type { Env } from "../env";

/**
 * The API's PostHog error tracking and logs, labelled with its revision. Off without `POSTHOG_KEY`.
 * Exception messages are withheld, as describeError leaves them out of the logs.
 */
export function createApiReports(
  env: Pick<Env, "POSTHOG_KEY" | "POSTHOG_HOST" | "APP_REVISION" | "NODE_ENV">,
  options: Omit<ServerReportsOptions, "scrubMessage"> = {},
): ServerReports {
  return createServerReports(
    {
      key: env.POSTHOG_KEY,
      host: env.POSTHOG_HOST,
      service: REPORTS_SERVICE,
      version: env.APP_REVISION,
      environment: env.NODE_ENV,
    },
    { ...options, scrubMessage: () => WITHHELD_MESSAGE },
  );
}
