import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { SiteHeader } from "#/features/app-shell/site-header";
import { PublishToHubDialog } from "#/features/hub/publish-to-hub-dialog";
import { webReadyPhotos } from "#/features/hub/__tests__/fixtures";

import { API_URL, mockApi, renderWithApi } from "./render";

const hrefs = () => [...document.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href"));

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe("without an API", () => {
  it("shows neither the Hub nor the account in the top bar, and asks nothing", async () => {
    const api = mockApi([]);
    const { unmount } = renderWithApi(createElement(SiteHeader, { page: "studio" }), { fetch: api.fetch });
    cleanup = unmount;
    await vi.waitFor(() => expect(hrefs()).toContain("/studio"));
    expect(hrefs()).not.toContain("/hub");
    expect(hrefs()).not.toContain("/account");
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it("renders no publish dialog, even when asked to open it", async () => {
    const api = mockApi([]);
    const { container, unmount } = renderWithApi(
      createElement(PublishToHubDialog, {
        isOpen: true,
        onOpenChange: () => undefined,
        pipeline: webReadyPhotos(),
      }),
      { fetch: api.fetch },
    );
    cleanup = unmount;
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The theme always renders its own wrapper, so check that nothing is inside it.
    expect(container.textContent).toBe("");
    expect(container.querySelector("input, textarea, button, form")).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(api.fetch).not.toHaveBeenCalled();
  });
});

describe("with an API", () => {
  it("adds the Hub and the account to the top bar", async () => {
    const api = mockApi([]);
    const { unmount } = renderWithApi(createElement(SiteHeader, { page: "hub" }), {
      apiUrl: API_URL,
      fetch: api.fetch,
    });
    cleanup = unmount;
    await vi.waitFor(() => expect(hrefs()).toContain("/hub"));
    expect(hrefs()).toContain("/account");
  });
});
