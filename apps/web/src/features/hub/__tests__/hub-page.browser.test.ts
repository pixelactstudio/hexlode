import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { API_URL, button, inputLabelled, mockApi, renderWithApi, typeInto } from "#/features/api/__tests__/render";
import { HubPage } from "#/features/hub/hub-page";

import { hubSummary } from "./fixtures";

const WAIT = { timeout: 5000 };

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

/** A Hub of two pages, filtered by `q` on the title. */
function hubApi() {
  const all = [
    hubSummary(1, { title: "Web photos" }),
    hubSummary(2, { title: "Print photos", nodeCount: 1 }),
    hubSummary(3, { title: "Icons", isTool: true }),
  ];
  return mockApi([
    {
      method: "GET",
      path: "/v1/hub/pipelines",
      respond: (request) => {
        const params = new URL(request.url).searchParams;
        const q = params.get("q")?.toLowerCase() ?? "";
        const matching = all.filter((item) => item.title.toLowerCase().includes(q));
        if (params.get("cursor") === "page-2") return { items: matching.slice(2), nextCursor: null };
        return { items: matching.slice(0, 2), nextCursor: matching.length > 2 ? "page-2" : null };
      },
    },
  ]);
}

const titles = (container: HTMLElement) =>
  ["Web photos", "Print photos", "Icons"].filter((title) => container.textContent?.includes(title));

describe("the Hub page", () => {
  it("lists pipelines with their owner, node count and stars, and loads the next page from the cursor", async () => {
    const api = hubApi();
    const { container, unmount } = renderWithApi(createElement(HubPage), { apiUrl: API_URL, fetch: api.fetch });
    cleanup = unmount;
    await vi.waitFor(() => expect(titles(container)).toEqual(["Web photos", "Print photos"]), WAIT);
    expect(container.textContent).toContain("by Ada");
    expect(container.textContent).toContain("6 nodes");
    expect(container.textContent).toContain("1 node");
    expect(container.querySelector('a[href="/hub/pipeline-1"]')).not.toBeNull();
    const first = new URL(api.requests[0]?.url ?? "");
    expect(first.searchParams.get("sort")).toBe("recent");
    expect(first.searchParams.has("cursor")).toBe(false);
    expect(api.requests[0]?.credentials).toBe("include");

    button("Load more")?.click();
    await vi.waitFor(() => expect(titles(container)).toEqual(["Web photos", "Print photos", "Icons"]), WAIT);
    expect(new URL(api.requests.at(-1)?.url ?? "").searchParams.get("cursor")).toBe("page-2");
    expect(button("Load more")).toBeNull();
  });

  it("sends what the person searches for and shows only the matches", async () => {
    const api = hubApi();
    const { container, unmount } = renderWithApi(createElement(HubPage), { apiUrl: API_URL, fetch: api.fetch });
    cleanup = unmount;
    await vi.waitFor(() => expect(titles(container)).toHaveLength(2), WAIT);
    const search = inputLabelled("Search the Hub");
    if (!search) throw new Error("No search field");
    typeInto(search, "print");
    await vi.waitFor(() => expect(titles(container)).toEqual(["Print photos"]), WAIT);
    expect(new URL(api.requests.at(-1)?.url ?? "").searchParams.get("q")).toBe("print");
  });

  it("shows the API’s error and tries again on request", async () => {
    let fail = true;
    const api = mockApi([
      {
        method: "GET",
        path: "/v1/hub/pipelines",
        status: 503,
        respond: () => ({ error: { code: "UNAVAILABLE", message: "The Hub is resting" } }),
      },
    ]);
    const { container, unmount } = renderWithApi(createElement(HubPage), {
      apiUrl: API_URL,
      fetch: (input, init) => {
        if (fail) return api.fetch(input, init);
        return Promise.resolve(Response.json({ items: [hubSummary(1, { title: "Web photos" })], nextCursor: null }));
      },
    });
    cleanup = unmount;
    await vi.waitFor(() => expect(container.textContent).toContain("The Hub is resting"), WAIT);
    fail = false;
    button("Try again")?.click();
    await vi.waitFor(() => expect(titles(container)).toEqual(["Web photos"]), WAIT);
  });
});
