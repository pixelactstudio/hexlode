import { playwright } from "vite-plus/test/browser-playwright";

import { isChromiumOnly, parseTestBrowsers, type TestBrowser } from "./browsers.ts";
import { env } from "./env.ts";

/** The browsers browser-mode tests run in, from `VITEST_BROWSERS`. */
export const TEST_BROWSERS = parseTestBrowsers(env.VITEST_BROWSERS);

/**
 * Playwright, with the system Chromium at `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when Chromium runs
 * alone. Launch options apply to every browser, so the path is left out for any other list.
 */
export function browserProvider(browsers: readonly TestBrowser[] = TEST_BROWSERS) {
  return playwright({
    launchOptions: {
      executablePath: isChromiumOnly(browsers) ? env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH : undefined,
    },
  });
}

export function browserInstances(browsers: readonly TestBrowser[] = TEST_BROWSERS) {
  return browsers.map((browser) => ({ browser }));
}
