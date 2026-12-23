import { describe, expect, it } from "vite-plus/test";

import type { ItemMeta } from "@hexlode/core/engine";
import { productRegistry } from "@hexlode/core/nodes";
import { QUICK_TOOL_DEFINITIONS, quickToolPipeline } from "#/features/quick-tools/tools";
import { chooseEdge, expectedAt, outputFacts, previewPipeline } from "#/features/tool-workspace/preview-plan";

const PHOTO: ItemMeta = {
  kind: "image",
  format: "jpeg",
  name: "photo.jpg",
  size: 4_000_000,
  width: 4000,
  height: 3000,
  orientation: 1,
  source: { size: 4_000_000, format: "jpeg" },
};
const compress = quickToolPipeline("compress", QUICK_TOOL_DEFINITIONS.compress.defaults);
const avif = quickToolPipeline("convert", { format: "avif", quality: 60, lossless: false });
const stepSettings = (pipeline: typeof compress) => pipeline.nodes.find((node) => node.id === "step")?.settings;

describe("the size a preview works at", () => {
  /** One second per million pixels. */
  const slow = (meta: ItemMeta) => ((meta.width ?? 0) * (meta.height ?? 0)) / 1000;

  it("is the file's own when that is quick enough", () => {
    expect(chooseEdge({ ...PHOTO, width: 1600, height: 1200 }, slow)).toBeNull();
  });

  it("is the largest copy that renders in time", () => {
    // 2048 × 1536 takes 3.1 seconds and 1440 × 1080 takes 1.6.
    expect(chooseEdge(PHOTO, slow)).toBe(1440);
  });

  it("is the smallest copy when nothing is quick enough", () => {
    expect(chooseEdge(PHOTO, () => 60_000)).toBe(720);
  });
});

describe("what the engine expects", () => {
  it("knows the new dimensions without the pixels", () => {
    const resize = quickToolPipeline("resize", { ...QUICK_TOOL_DEFINITIONS.resize.defaults, longestEdge: 1000 });
    expect(expectedAt(resize, productRegistry, PHOTO, "output")).toMatchObject([{ width: 1000, height: 750 }]);
  });

  it("does not guess when a node has to see the pixels", () => {
    const [files, step, output] = compress.nodes;
    const trimmed = { ...compress, nodes: [files, { ...step, type: "auto-trim", settings: {} }, output] };
    expect(expectedAt(trimmed, productRegistry, PHOTO, "output")).toBeNull();
  });
});

describe("a pipeline on a smaller copy", () => {
  it("is the same pipeline when the image is not scaled", () => {
    expect(previewPipeline(compress, productRegistry, PHOTO, null)).toBe(compress);
    expect(previewPipeline(compress, productRegistry, PHOTO, 4096)).toBe(compress);
  });

  it("aims for a target size that leads to the same quality", () => {
    const target = quickToolPipeline("compress", {
      mode: "target",
      quality: 75,
      targetKilobytes: 200,
      format: "original",
    });
    // Half as wide and high is a quarter of the pixels.
    expect(stepSettings(previewPipeline(target, productRegistry, PHOTO, 2000))).toMatchObject({ targetKilobytes: 50 });
  });

  it("scales a box the image is cut to, so the result keeps its shape", () => {
    const settings = { ...QUICK_TOOL_DEFINITIONS.resize.defaults, mode: "box" as const, width: 1080, height: 1350 };
    const fill = quickToolPipeline("resize", { ...settings, fit: "fill" });
    expect(stepSettings(previewPipeline(fill, productRegistry, PHOTO, 2000))).toMatchObject({
      width: 540,
      height: 675,
    });
    const fit = quickToolPipeline("resize", { ...settings, fit: "fit" });
    expect(stepSettings(previewPipeline(fit, productRegistry, PHOTO, 2000))).toMatchObject({
      width: 1080,
      height: 1350,
    });
  });
});

describe("what a preview says about the saved file", () => {
  const preview = { nodeId: "output", status: "processed" as const, format: "avif", warnings: [] };

  it("is exact at full size", () => {
    const facts = outputFacts({
      preview: { ...preview, width: 4000, height: 3000, size: 900_000 },
      pipeline: avif,
      expected: PHOTO,
      meta: PHOTO,
      edge: null,
    });
    expect(facts).toEqual({ format: "avif", width: 4000, height: 3000, size: 900_000, approximate: false });
  });

  it("scales the size of a smaller copy by area and keeps the real dimensions", () => {
    const facts = outputFacts({
      preview: { ...preview, width: 2000, height: 1500, size: 200_000 },
      pipeline: avif,
      expected: PHOTO,
      meta: PHOTO,
      edge: 2000,
    });
    expect(facts).toEqual({ format: "avif", width: 4000, height: 3000, size: 800_000, approximate: true });
  });

  it("scales the dimensions too when the engine could not foresee them", () => {
    const facts = outputFacts({
      preview: { ...preview, width: 1000, height: 500, size: 1000 },
      pipeline: avif,
      expected: undefined,
      meta: PHOTO,
      edge: 2000,
    });
    expect(facts).toMatchObject({ width: 2000, height: 1000, size: 4000 });
  });

  it("is never larger than the original when the tool keeps the smaller file", () => {
    const facts = outputFacts({
      preview: { ...preview, format: "jpeg", width: 2000, height: 1500, size: 2_000_000 },
      pipeline: compress,
      expected: PHOTO,
      meta: PHOTO,
      edge: 2000,
    });
    expect(facts.size).toBe(PHOTO.size);
  });
});
