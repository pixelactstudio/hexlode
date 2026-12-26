/** Chooses, at build time, the public settings a build carries. */
import type { PublicConfig } from "#/features/usage/types";
import { parsePublicConfig } from "#/features/usage/validators";

export function buildPublicConfig(
  environment: Record<string, string | undefined>,
  { packageVersion, production }: { packageVersion: string; production: boolean },
): PublicConfig {
  const { CF_PAGES, CF_PAGES_BRANCH, CF_PAGES_COMMIT_SHA } = environment;
  return parsePublicConfig({
    ...environment,
    HEXLODE_VERSION:
      environment.HEXLODE_VERSION ||
      (CF_PAGES_COMMIT_SHA ? `${packageVersion}+${CF_PAGES_COMMIT_SHA.slice(0, 7)}` : undefined),
    // A Pages preview that was not told its name must still stay out of production numbers.
    HEXLODE_ENVIRONMENT:
      environment.HEXLODE_ENVIRONMENT || (CF_PAGES && CF_PAGES_BRANCH !== "main" ? "preview" : undefined),
    NODE_ENV: production ? "production" : "development",
  });
}
