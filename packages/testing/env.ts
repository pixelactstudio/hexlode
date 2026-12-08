/** Settings every integration test process starts with. None of them is a real credential. */
export const TEST_ENV_DEFAULTS = {
  NODE_ENV: "test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123",
  BETTER_AUTH_URL: "http://localhost:8787",
  WEB_ORIGINS: "http://localhost:3000",
  PASSKEY_RP_ID: "localhost",
  APP_REVISION: "test",
  RATE_LIMIT_PER_IP: "100000",
  RATE_LIMIT_PER_CALLER: "100000",
} as const satisfies Record<string, string>;
