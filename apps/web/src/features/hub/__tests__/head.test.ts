import { describe, expect, it } from "vite-plus/test";

import { hubHead, hubPipelineHead } from "#/features/hub/head";

import { hubPipeline } from "./fixtures";

const robots = (head: { meta: Array<Record<string, string>> }) =>
  head.meta.find((tag) => tag.name === "robots")?.content;

describe("Hub head tags", () => {
  it("indexes the Hub list only where an API is configured", () => {
    expect(robots(hubHead(false))).toBe("noindex");
    expect(robots(hubHead(true))).toBeUndefined();
  });

  it("indexes a public pipeline with its own title, description and canonical link", () => {
    const head = hubPipelineHead(
      hubPipeline({ slug: "web-photos", title: "Web photos", description: "Small WebP files" }),
    );
    expect(robots(head)).toBeUndefined();
    expect(head.meta).toContainEqual({ name: "description", content: "Small WebP files" });
    expect(head.meta).toContainEqual({ property: "og:title", content: "Web photos" });
    const canonical = "links" in head ? head.links[0] : undefined;
    expect(canonical?.rel).toBe("canonical");
    expect(canonical?.href.endsWith("/hub/web-photos")).toBe(true);
  });

  it("keeps unlisted, archived and unreadable pipelines out of the index", () => {
    expect(robots(hubPipelineHead(hubPipeline({ visibility: "unlisted" })))).toBe("noindex");
    expect(robots(hubPipelineHead(hubPipeline({ archivedAt: "2026-11-03T10:00:00.000Z" })))).toBe("noindex");
    expect(robots(hubPipelineHead(null))).toBe("noindex");
    expect(hubPipelineHead(hubPipeline({ visibility: "unlisted" }))).not.toHaveProperty("links");
  });
});
