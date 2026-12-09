import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// The server hands the browser its settings at runtime, so one image works with any keys.
describe("starting analytics, error tracking and logs", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("posthog-js");
    vi.resetModules();
  });

  it("starts PostHog with the key and host from the public config", async () => {
    vi.stubGlobal("window", {});
    const init = vi.fn();
    vi.doMock("posthog-js", () => ({ default: { init, capture: vi.fn() } }));
    const { startAnalytics } = await import("#/features/usage/usage");
    await startAnalytics({ posthogKey: "phc_runtime", posthogHost: "https://eu.i.posthog.com" });
    expect(init).toHaveBeenCalledWith("phc_runtime", expect.objectContaining({ api_host: "https://eu.i.posthog.com" }));
  });
});
