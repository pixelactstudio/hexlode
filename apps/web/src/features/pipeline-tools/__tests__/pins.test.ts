import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import {
  exportPipelineFile,
  importPipelineFile,
  MAX_PINNED_SETTINGS,
  MAX_RESIZE_DIMENSION,
  type NamedPipeline,
  type Pipeline,
  pipelineLinkPayload,
  readPipelineLink,
} from "@hexlode/format";

import {
  describeTool,
  labelPin,
  pinField,
  pinnableSettings,
  prunePins,
  settingLabel,
  togglePin,
  toolFields,
  withPinnedValue,
} from "#/features/pipeline-tools/pins";

const node = (id: string, type: string, settings: Record<string, unknown> = {}) => ({
  id,
  type,
  settings,
  position: { x: 0, y: 0 },
});

const PIPELINE: Pipeline = {
  nodes: [
    node("files", "files"),
    node("resize", "resize", { mode: "width", width: 640 }),
    node("convert", "convert", { format: "jpeg" }),
    node("filter", "filter"),
    node("background", "background"),
    node("output", "output"),
  ],
  connections: [
    { id: "a", source: "files", sourcePort: "out", target: "resize" },
    { id: "b", source: "resize", sourcePort: "out", target: "convert" },
    { id: "c", source: "convert", sourcePort: "out", target: "output" },
  ],
};

function nodeOf(id: string) {
  const found = PIPELINE.nodes.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`No node ${id}`);
  return found;
}

describe("pinned setting fields", () => {
  it("reads each setting's control from the node's settings schema", () => {
    expect(pinField(productRegistry, nodeOf("resize"), "width")).toEqual({
      kind: "number",
      key: "width",
      label: "Width",
      integer: true,
      min: 1,
      max: MAX_RESIZE_DIMENSION,
    });
    expect(pinField(productRegistry, nodeOf("resize"), "allowUpscale")).toMatchObject({ kind: "boolean" });
    expect(pinField(productRegistry, nodeOf("resize"), "mode")).toMatchObject({
      kind: "choice",
      label: "Mode",
      options: expect.arrayContaining([{ value: "longestEdge", label: "Longest edge" }]),
    });
    expect(pinField(productRegistry, nodeOf("background"), "colour")).toMatchObject({ kind: "colour" });
  });

  it("shows an encoder's options as a group and leaves lists and unknown keys unpinnable", () => {
    const jpeg = pinField(productRegistry, nodeOf("convert"), "jpeg");
    expect(jpeg).toMatchObject({ kind: "group", label: "JPEG" });
    expect(jpeg?.kind === "group" ? jpeg.fields.map((field) => field.key) : []).toEqual([
      "quality",
      "progressive",
      "chromaSubsampling",
    ]);
    expect(pinField(productRegistry, nodeOf("filter"), "rules")).toBeNull();
    expect(pinField(productRegistry, nodeOf("resize"), "nonsense")).toBeNull();
    expect(pinnableSettings(productRegistry, nodeOf("filter"))).toEqual([]);
  });

  it("spells out keys it has no label for", () => {
    expect(settingLabel("longestEdge")).toBe("Longest edge");
    expect(settingLabel("jxl")).toBe("JPEG XL");
  });
});

describe("pins", () => {
  it("pins and unpins a setting, making the tool after the pipeline's name", () => {
    const tool = togglePin(undefined, "resize", "width", "Shrink photos");
    expect(tool).toEqual({ title: "Shrink photos", pinned: [{ node: "resize", setting: "width" }] });
    expect(togglePin(tool, "resize", "width", "Shrink photos").pinned).toEqual([]);
  });

  it("refuses pins past the limit", () => {
    let tool = togglePin(undefined, "resize", "width", "Many");
    for (let index = 1; index < MAX_PINNED_SETTINGS; index += 1) {
      tool = togglePin(tool, `node-${index}`, "width", "Many");
    }
    expect(togglePin(tool, "resize", "height", "Many").pinned).toHaveLength(MAX_PINNED_SETTINGS);
  });

  it("labels a pin, and a blank label goes back to the setting's own name", () => {
    const tool = labelPin(togglePin(undefined, "resize", "width", "T"), "resize", "width", "  Width in pixels ");
    expect(tool.pinned).toEqual([{ node: "resize", setting: "width", label: "Width in pixels" }]);
    expect(labelPin(tool, "resize", "width", " ").pinned).toEqual([{ node: "resize", setting: "width" }]);
  });

  it("keeps a title when the new one is blank and drops a blank description", () => {
    const tool = describeTool(undefined, { title: "Resize for the shop", description: "Any size." }, "x");
    expect(tool).toEqual({ title: "Resize for the shop", description: "Any size.", pinned: [] });
    expect(describeTool(tool, { title: "  ", description: "" }, "x")).toEqual({
      title: "Resize for the shop",
      pinned: [],
    });
  });

  it("drops pins of nodes and settings the pipeline no longer has", () => {
    const tool = {
      title: "T",
      pinned: [
        { node: "resize", setting: "width" },
        { node: "gone", setting: "width" },
        { node: "resize", setting: "gone" },
      ],
    };
    expect(prunePins(tool, PIPELINE, productRegistry)?.pinned).toEqual([{ node: "resize", setting: "width" }]);
    const kept = { title: "T", pinned: [{ node: "resize", setting: "width" }] };
    expect(prunePins(kept, PIPELINE, productRegistry)).toBe(kept);
  });
});

describe("tool mode", () => {
  const named: NamedPipeline = {
    name: "Shop images",
    pipeline: PIPELINE,
    tool: {
      title: "Shop images",
      pinned: [
        { node: "convert", setting: "jpeg", label: "Quality" },
        { node: "resize", setting: "width" },
      ],
    },
  };

  it("shows only the pinned settings, in the tool's order, under their labels", () => {
    const fields = toolFields(named, productRegistry);
    expect(fields.map(({ label, value, pin }) => [pin.setting, label, value])).toEqual([
      ["jpeg", "Quality", { quality: 82, progressive: true, chromaSubsampling: "420" }],
      ["width", "Width", 640],
    ]);
    expect(toolFields({ ...named, tool: undefined }, productRegistry)).toEqual([]);
  });

  it("changes a pinned value, inside a group too, and refuses values the node refuses", () => {
    const [jpeg, width] = named.tool?.pinned ?? [];
    if (!jpeg || !width) throw new Error("missing pins");
    const narrower = withPinnedValue(PIPELINE, productRegistry, width, 320);
    expect(narrower.nodes.find((candidate) => candidate.id === "resize")?.settings).toEqual({
      mode: "width",
      width: 320,
    });
    const lower = withPinnedValue(PIPELINE, productRegistry, jpeg, 40, "quality");
    expect(lower.nodes.find((candidate) => candidate.id === "convert")?.settings.jpeg).toMatchObject({
      quality: 40,
      progressive: true,
    });
    expect(withPinnedValue(PIPELINE, productRegistry, width, 0)).toBe(PIPELINE);
    // The pipeline the tool came with is never changed.
    expect(nodeOf("resize").settings).toEqual({ mode: "width", width: 640 });
  });

  it("keeps pins and labels through the pipeline file and a pipeline link", async () => {
    const pipeline: Pipeline = {
      nodes: PIPELINE.nodes.filter((candidate) => ["files", "resize", "convert", "output"].includes(candidate.id)),
      connections: PIPELINE.connections,
    };
    const shared = { ...named, pipeline };
    expect(importPipelineFile(exportPipelineFile(shared), productRegistry).tool).toEqual(named.tool);
    const opened = await readPipelineLink(await pipelineLinkPayload(shared), productRegistry);
    expect(opened.tool).toEqual(named.tool);
    expect(toolFields(opened, productRegistry).map(({ label }) => label)).toEqual(["Quality", "Width"]);
  });
});
