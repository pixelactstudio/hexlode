import { describe, expect, it } from "vite-plus/test";

import { pageOf } from "#/features/app-shell/pages";

describe("pageOf", () => {
  it("names the fixed pages", () => {
    expect(pageOf("/")).toBe("home");
    expect(pageOf("/studio")).toBe("studio");
    expect(pageOf("/privacy")).toBe("privacy");
  });

  it("names each quick tool by its path", () => {
    expect(pageOf("/convert")).toBe("convert");
    expect(pageOf("/strip-metadata")).toBe("strip-metadata");
  });

  it("names the Hub, its pipelines and the account page", () => {
    expect(pageOf("/hub")).toBe("hub");
    expect(pageOf("/hub/sharpen-and-shrink-x7k2p9")).toBe("hub");
    expect(pageOf("/account")).toBe("account");
    expect(pageOf("/hubcap")).toBe("other");
  });

  it("treats saved pipelines as tool pages", () => {
    expect(pageOf("/tools/abc123")).toBe("tool");
  });

  it("ignores a trailing slash", () => {
    expect(pageOf("/studio/")).toBe("studio");
    expect(pageOf("/crop/")).toBe("crop");
  });

  it("falls back for unknown paths", () => {
    expect(pageOf("/nowhere")).toBe("other");
  });
});
