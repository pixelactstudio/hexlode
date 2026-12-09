import { describe, expect, it, vi } from "vite-plus/test";

import { loadHubPipeline } from "#/features/hub/load-hub-pipeline";

import { hubPipeline } from "./fixtures";

const API_URL = "https://api.example.test";

function answering(response: () => Response) {
  return vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve().then(response));
}

describe("loading a Hub pipeline for its page", () => {
  it("asks nothing when no API is configured", async () => {
    const fetch = answering(() => Response.json({}));
    expect(await loadHubPipeline(undefined, "web-photos", new AbortController().signal, fetch)).toEqual({
      configured: false,
      pipeline: null,
      readAt: 0,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks nothing for a slug the Hub could never have made", async () => {
    const fetch = answering(() => Response.json({}));
    const loaded = await loadHubPipeline(API_URL, "x".repeat(500), new AbortController().signal, fetch);
    expect(loaded).toEqual({ configured: true, pipeline: null, readAt: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns the pipeline the API sends", async () => {
    const pipeline = hubPipeline({ slug: "web-photos" });
    const fetch = answering(() => Response.json(pipeline));
    const loaded = await loadHubPipeline(API_URL, "web-photos", new AbortController().signal, fetch);
    expect(loaded.pipeline).toEqual(pipeline);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(`${API_URL}/v1/hub/pipelines/web-photos`);
  });

  it("leaves the page to try again when the API fails", async () => {
    const fetch = answering(() =>
      Response.json({ error: { code: "NOT_FOUND", message: "No such pipeline" } }, { status: 404 }),
    );
    expect(await loadHubPipeline(API_URL, "gone", new AbortController().signal, fetch)).toEqual({
      configured: true,
      pipeline: null,
      readAt: 0,
    });
  });
});
