import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// Content blockers stop posthog-js from loading. The app must carry on, errors and logs included.
describe("when a content blocker stops the analytics libraries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("posthog-js");
    vi.resetModules();
  });

  it("starts analytics without throwing and keeps tracking harmless", async () => {
    vi.stubGlobal("window", {});
    vi.doMock("posthog-js", () => {
      throw new Error("Error loading dynamically imported module");
    });
    const { startAnalytics, track } = await import("#/features/usage/usage");
    await expect(startAnalytics({ posthogKey: "phc_test" })).resolves.toBeUndefined();
    expect(() => track("page_viewed", { page: "quick-tool", tool: "convert" })).not.toThrow();
  });
});
