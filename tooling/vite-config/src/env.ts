import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

/** Settings the shared test configs read from the environment. */
export const env = createEnv({
  server: {
    /** Comma-separated browsers for browser-mode tests: chromium, firefox or webkit. */
    VITEST_BROWSERS: z.string().optional(),
    /** A system Chromium, for machines where Playwright's own build does not run. */
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: z.string().min(1).optional(),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
