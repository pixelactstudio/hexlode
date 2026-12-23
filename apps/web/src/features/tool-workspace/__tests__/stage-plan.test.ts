import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_TOOLS } from "#/features/built-in-tools/tools";
import { QUICK_TOOL_DEFINITIONS, type QuickTool, quickToolPipeline } from "#/features/quick-tools/tools";
import { comparisonOf, makesSeveralFiles, stagePlan } from "#/features/tool-workspace/stage-plan";

const kindOf = (tool: QuickTool) =>
  stagePlan(quickToolPipeline(tool, QUICK_TOOL_DEFINITIONS[tool].defaults), "output").kind;

describe("the stage", () => {
  it("draws the crop frame for Crop, lists metadata for Strip metadata and compares the others", () => {
    expect(kindOf("crop")).toBe("crop");
    expect(kindOf("strip-metadata")).toBe("metadata");
    for (const tool of ["compress", "convert", "resize", "rotate"] as const) expect(kindOf(tool)).toBe("image");
  });

  it("lays out the page for a PDF, with the image that reaches the PDF node", () => {
    const pdf = BUILT_IN_TOOLS.find((tool) => tool.slug === "jpg-to-pdf");
    if (!pdf) throw new Error("No PDF tool");
    expect(stagePlan(pdf.pipeline, "output")).toMatchObject({
      kind: "pdf",
      imageNodeId: "rotate",
      node: { id: "pdf" },
    });
  });

  it("compares a crop that is one step of several, as a frame would not show the rest", () => {
    const crop = quickToolPipeline("crop", QUICK_TOOL_DEFINITIONS.crop.defaults);
    const longer = {
      ...crop,
      nodes: [...crop.nodes, { id: "more", type: "adjust", settings: {}, position: { x: 0, y: 0 } }],
    };
    expect(stagePlan(longer, "output").kind).toBe("image");
  });

  it("knows a pipeline that makes several files from an image", () => {
    const convert = quickToolPipeline("convert", QUICK_TOOL_DEFINITIONS.convert.defaults);
    expect(makesSeveralFiles(convert)).toBe(false);
    const [files, step, output] = convert.nodes;
    expect(makesSeveralFiles({ ...convert, nodes: [files, { ...step, type: "favicon" }, output] })).toBe(true);
  });
});

describe("setting an image against its original", () => {
  it("splits images of one shape, also when an edge was rounded", () => {
    expect(comparisonOf({ width: 4000, height: 3000 }, { width: 1920, height: 1440 })).toBe("split");
    expect(comparisonOf({ width: 48, height: 32 }, { width: 10, height: 7 })).toBe("split");
  });

  it("switches between images of different shapes", () => {
    expect(comparisonOf({ width: 4000, height: 3000 }, { width: 3000, height: 4000 })).toBe("switch");
    expect(comparisonOf({ width: 4000, height: 3000 }, { width: 1080, height: 1350 })).toBe("switch");
  });
});
