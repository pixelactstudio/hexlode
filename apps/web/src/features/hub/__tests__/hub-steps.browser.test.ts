import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { API_URL, mockApi, renderWithApi } from "#/features/api/__tests__/render";
import { HubPipelineSteps } from "#/features/hub/hub-steps";

import { GLOW_SHA, hubNode, withCustomNode } from "./hub-custom-nodes";

const WAIT = { timeout: 5000 };

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function render(fetch: typeof globalThis.fetch) {
  const { container, unmount } = renderWithApi(createElement(HubPipelineSteps, { named: withCustomNode() }), {
    apiUrl: API_URL,
    fetch,
  });
  cleanup = unmount;
  return container;
}

describe("the steps of a Hub pipeline", () => {
  it("names a custom node by its manifest, read from the Hub by its SHA-256", async () => {
    const api = mockApi([{ method: "GET", path: `/v1/hub/nodes/${GLOW_SHA}`, respond: () => hubNode("Soft glow") }]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain("Soft glow"), WAIT);
    expect(container.textContent).toContain("Resize");
    expect(container.textContent).toContain("Blurs the highlights.");
    // Only metadata is read: the module itself is downloaded when the pipeline runs.
    expect(api.requests.map((request) => new URL(request.url).pathname)).toEqual([`/v1/hub/nodes/${GLOW_SHA}`]);
  });

  it("names a custom node by the id the pipeline lists while the Hub cannot say more", async () => {
    const api = mockApi([]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(api.requests).toHaveLength(1), WAIT);
    await vi.waitFor(() => expect(container.textContent).toContain("soft-glow@1.0.0"), WAIT);
  });

  it("shows a manifest’s name and description as text, never as markup", async () => {
    const hostile = '<img src="x" onerror="window.hexlodeHubXss = true">Glow';
    const api = mockApi([
      {
        method: "GET",
        path: `/v1/hub/nodes/${GLOW_SHA}`,
        respond: () => ({ ...hubNode(hostile), description: '<a href="javascript:alert(1)">more</a>' }),
      },
    ]);
    const container = render(api.fetch);
    await vi.waitFor(() => expect(container.textContent).toContain(hostile), WAIT);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect((window as { hexlodeHubXss?: boolean }).hexlodeHubXss).toBeUndefined();
  });
});
