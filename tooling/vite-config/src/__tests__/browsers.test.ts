import { describe, expect, it } from "vite-plus/test";

import { isChromiumOnly, isWebkitOnly, parseTestBrowsers } from "../browsers";

describe("parseTestBrowsers", () => {
  it("runs Chromium alone when no list is set", () => {
    expect(parseTestBrowsers(undefined)).toEqual(["chromium"]);
  });

  it("reads a comma-separated list, ignoring spaces, empty entries and repeats", () => {
    expect(parseTestBrowsers(" firefox, webkit,,firefox ")).toEqual(["firefox", "webkit"]);
  });

  it("rejects a browser Playwright does not run", () => {
    expect(() => parseTestBrowsers("chromium,safari")).toThrow();
  });

  it("rejects a list with no browser in it", () => {
    expect(() => parseTestBrowsers(" , ")).toThrow();
  });
});

describe("browser list checks", () => {
  it("tells Chromium alone apart from lists that include it", () => {
    expect(isChromiumOnly(["chromium"])).toBe(true);
    expect(isChromiumOnly(["chromium", "firefox"])).toBe(false);
  });

  it("tells WebKit alone apart from lists that include it", () => {
    expect(isWebkitOnly(["webkit"])).toBe(true);
    expect(isWebkitOnly(["chromium", "webkit"])).toBe(false);
  });
});
