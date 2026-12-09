import { z } from "zod";

export const TEST_BROWSER_NAMES = ["chromium", "firefox", "webkit"] as const;

export type TestBrowser = (typeof TEST_BROWSER_NAMES)[number];

const DEFAULT_TEST_BROWSERS = "chromium";

const testBrowsersSchema = z.array(z.enum(TEST_BROWSER_NAMES)).min(1);

/** Reads a comma-separated browser list such as `chromium,firefox`. Chromium when unset. */
export function parseTestBrowsers(value: string | undefined): TestBrowser[] {
  const names = (value ?? DEFAULT_TEST_BROWSERS)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return [...new Set(testBrowsersSchema.parse(names))];
}

/** True when the list is Chromium alone, the only case a system Chromium path applies to. */
export function isChromiumOnly(browsers: readonly TestBrowser[]) {
  return browsers.length === 1 && browsers[0] === "chromium";
}

/** True when the list is WebKit alone, whose Playwright build fails every OPFS call. */
export function isWebkitOnly(browsers: readonly TestBrowser[]) {
  return browsers.length === 1 && browsers[0] === "webkit";
}
