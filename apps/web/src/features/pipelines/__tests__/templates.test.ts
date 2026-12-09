import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { exportPipelineFile, importPipelineFile, pipelineLinkUrl, readPipelineLink } from "@hexlode/format";
import { availableTemplates, TEMPLATES } from "#/features/pipelines/templates";

const ORIGIN = "https://hexlode.damnlabs.com";

describe("templates", () => {
  it("offers every template whose nodes all exist, with Blank last", () => {
    expect(availableTemplates(productRegistry).map((template) => template.id)).toEqual([
      "web-ready-photos",
      "email-photos",
      "remove-location",
      "square-thumbnails",
      "webp-and-avif",
      "responsive-images",
      "watermark-and-compress",
      "instagram-carousel",
      "blank",
    ]);
  });

  it("hides templates that need nodes the registry does not have", () => {
    const registry = {
      get: (type: string) => (type === "files" ? productRegistry.get(type) : undefined),
      list: () => [],
    };
    expect(availableTemplates(registry).map((template) => template.id)).toEqual(["blank"]);
  });

  it("are each a valid pipeline file", () => {
    for (const template of TEMPLATES) {
      const text = exportPipelineFile({ name: template.name, pipeline: template.pipeline });
      expect(importPipelineFile(text, productRegistry).pipeline).toEqual(template.pipeline);
    }
  });

  it.each(availableTemplates(productRegistry).map((template) => [template.name, template]))(
    "travel in a link unchanged: %s",
    async (_name, template) => {
      const url = await pipelineLinkUrl(ORIGIN, { name: template.name, pipeline: template.pipeline });
      expect(url.length).toBeLessThan(1500);
      expect(await readPipelineLink(new URL(url).hash, productRegistry)).toEqual({
        name: template.name,
        pipeline: template.pipeline,
      });
    },
  );
});
