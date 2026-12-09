import { processEnvironment, TEST_ENV_DEFAULTS } from "../env";

/** Fills in the test settings; values already in the environment win, `overrides` win over both. */
export function applyTestEnv(overrides: Readonly<Record<string, string | undefined>> = {}): void {
  for (const [key, value] of Object.entries(TEST_ENV_DEFAULTS)) {
    processEnvironment[key] ??= value;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) Reflect.deleteProperty(processEnvironment, key);
    else processEnvironment[key] = value;
  }
}

/**
 * Test runs never sign in with real providers, whatever the shell exports. They also always
 * validate the environment: CI skips validation for builds, and a skipped env.ts hands out raw
 * strings, such as WEB_ORIGINS unsplit, so the API under test would refuse its own web origin.
 */
export const PINNED_TEST_ENV = {
  NODE_ENV: TEST_ENV_DEFAULTS.NODE_ENV,
  SKIP_ENV_VALIDATION: undefined,
  BETTER_AUTH_SECRET: TEST_ENV_DEFAULTS.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: TEST_ENV_DEFAULTS.BETTER_AUTH_URL,
  GITHUB_CLIENT_ID: undefined,
  GITHUB_CLIENT_SECRET: undefined,
  GOOGLE_CLIENT_ID: undefined,
  GOOGLE_CLIENT_SECRET: undefined,
  CLIENT_IP_HEADER: undefined,
} as const satisfies Record<string, string | undefined>;
