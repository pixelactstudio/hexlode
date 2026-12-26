import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("reporting caught errors", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("posthog-js");
    vi.resetModules();
  });

  it("holds reports until PostHog loads, keeps a worker's name and stack, and sends each once", async () => {
    vi.stubGlobal("window", {});
    const captureException = vi.fn();
    vi.doMock("posthog-js", () => ({
      default: { init: vi.fn(), capture: vi.fn(), register: vi.fn(), captureException },
    }));
    const { reportError, startAnalytics } = await import("#/features/usage/usage");
    const fault = { name: "RuntimeError", message: "unreachable", stack: "RuntimeError: unreachable\n    at a.js:1:2" };
    reportError(fault, { source: "item", nodeType: "convert" });
    reportError(fault, { source: "item", nodeType: "convert" });
    await startAnalytics({ posthogKey: "phc_test" });
    reportError(fault, { source: "item", nodeType: "convert" });
    expect(captureException).toHaveBeenCalledTimes(1);
    const [error, properties] = captureException.mock.calls[0];
    expect(error).toBeInstanceOf(Error);
    expect({ name: error.name, message: error.message, stack: error.stack }).toEqual(fault);
    expect(properties).toEqual({ source: "item", nodeType: "convert" });
  });
});
