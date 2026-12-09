import { describe, expect, it } from "vite-plus/test";

import type { CustomNodeManifest } from "@hexlode/format";

import type { CustomNodeCall, CustomNodeService, LoadedCustomNode } from "../../custom-nodes/types.ts";
import type { SourceItem } from "../../engine/flow.ts";
import { createInlineHost } from "../../engine/inline-host.ts";
import { runPipeline } from "../../engine/runner.ts";
import type { AnyNodeDefinition, EngineServices, Item, RunEvent } from "../../engine/types.ts";
import type { ImageItem } from "../../images/types.ts";
import { customNodeDefinition, customNodeType, withCustomNodes } from "../custom-node.ts";

import { createTestRegistry, defineTestNode, pipelineOf, sourceNode } from "../../engine/__tests__/test-nodes.ts";

const SHA = "c".repeat(64);
const TYPE = customNodeType(SHA);

const MANIFEST: CustomNodeManifest = {
  name: "Posterize",
  version: "1.2.0",
  description: "Reduces each channel to a few levels.",
  settings: {
    type: "object",
    properties: {
      levels: { type: "integer", minimum: 2, maximum: 16, default: 4 },
      dither: { type: "boolean", default: false },
    },
  },
};

const CUSTOM: LoadedCustomNode = { sha256: SHA, manifest: MANIFEST, bytes: new Uint8Array([0]) };

/** A 2 × 1 image with its pixels already decoded, so no codec is needed. */
function imageSource(index: number): SourceItem {
  const item: ImageItem = {
    meta: {
      kind: "image",
      format: "png",
      name: `photo-${index}.png`,
      width: 2,
      height: 1,
      source: { size: 10, format: "png" },
    },
    payload: {
      pixels: { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]) },
      metadata: {},
      metadataChanged: false,
    },
  };
  return { index, key: `file-${index}`, meta: item.meta, load: async () => item };
}

/** Keeps every item that reaches it. */
function captureNode() {
  const items: Item[] = [];
  const node = defineTestNode({
    type: "capture",
    run: async (input) => {
      if (input.mode !== "each") throw new Error("each only");
      items.push(input.item);
      return [{ port: "out", item: input.item }];
    },
  });
  return { items, node };
}

/** Stands in for a host's custom node service: records each call and returns a 1 × 2 image. */
function fakeService() {
  const calls: CustomNodeCall[] = [];
  const service: CustomNodeService = {
    process: async (call) => {
      calls.push(call);
      return { width: 1, height: 2, data: new Uint8ClampedArray([9, 9, 9, 255, 8, 8, 8, 128]) };
    },
  };
  return { calls, service };
}

async function runWith(settings: Record<string, unknown>, services: Omit<EngineServices, "output">) {
  const capture = captureNode();
  const registry = createTestRegistry([sourceNode, capture.node]);
  const pipeline = pipelineOf(
    [
      ["files", "source"],
      ["custom", TYPE, settings],
      ["capture", "capture"],
    ],
    [
      ["files", "custom"],
      ["custom", "capture"],
    ],
  );
  const events: RunEvent[] = [];
  const result = await runPipeline({
    pipeline,
    registry,
    customNodes: [CUSTOM],
    sources: [imageSource(0)],
    host: createInlineHost({ registry, services: { codecs: {}, ...services } }),
    onEvent: (event) => events.push(event),
  });
  return { result, events, items: capture.items };
}

describe("custom nodes in the engine", () => {
  it("runs a custom: node through the host's service and passes its image on", async () => {
    const { calls, service } = fakeService();
    const { result, items } = await runWith({ levels: 8 }, { customNodes: service });

    expect(result.status).toBe("complete");
    expect(calls).toHaveLength(1);
    const [call] = calls as [CustomNodeCall];
    expect(call.sha256).toBe(SHA);
    expect(JSON.parse(call.settings)).toEqual({ levels: 8, dither: false });
    expect([...call.image.data]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);

    expect(items).toHaveLength(1);
    const [item] = items as [ImageItem];
    expect(item.meta).toMatchObject({ width: 1, height: 2, name: "photo-0.png", format: "png" });
    expect([...(item.payload.pixels?.data ?? [])]).toEqual([9, 9, 9, 255, 8, 8, 8, 128]);
  });

  it("fails the item, not the run, on a host without a custom node service", async () => {
    const { result, events, items } = await runWith({}, {});
    expect(result.status).toBe("complete");
    expect(items).toHaveLength(0);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "node-item",
        nodeId: "custom",
        status: "failed",
        error: "Custom nodes cannot run here.",
      }),
    );
  });

  it("refuses settings the manifest does not allow before the run starts", async () => {
    const { calls, service } = fakeService();
    await expect(runWith({ levels: 40 }, { customNodes: service })).rejects.toThrow(
      "The setting levels must be at most 16.",
    );
    expect(calls).toHaveLength(0);
  });

  it("refuses a custom node whose module was not loaded", async () => {
    const registry = createTestRegistry([sourceNode]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["custom", TYPE],
      ],
      [["files", "custom"]],
    );
    await expect(
      runPipeline({ pipeline, registry, sources: [imageSource(0)], host: createInlineHost({ registry }) }),
    ).rejects.toThrow(`Unknown node type: ${TYPE}`);
  });
});

describe("customNodeDefinition", () => {
  const definition: AnyNodeDefinition = customNodeDefinition(CUSTOM);

  it("names the node after its manifest and its type after its module", () => {
    expect(definition).toMatchObject({
      type: TYPE,
      label: "Posterize",
      description: MANIFEST.description,
      mode: "each",
    });
    expect(definition.ports({}).map((port) => port.id)).toEqual(["out"]);
  });

  it("parses settings with the manifest's defaults", () => {
    expect(definition.defaults).toEqual({ levels: 4, dither: false });
    expect(definition.parseSettings({ dither: true })).toEqual({ levels: 4, dither: true });
    expect(definition.schema.safeParse({ levels: 3.5 }).success).toBe(false);
  });

  it("keeps text settings out of analytics", () => {
    const withText = customNodeDefinition({
      sha256: SHA,
      manifest: {
        ...MANIFEST,
        settings: { type: "object", properties: { ...MANIFEST.settings.properties, caption: { type: "string" } } },
      },
    });
    expect(withText.privateSettings).toEqual(["caption"]);
  });

  it("adds custom nodes to a registry without hiding its own nodes", () => {
    const registry = withCustomNodes(createTestRegistry([sourceNode]), [CUSTOM]);
    expect(registry.get(TYPE)?.label).toBe("Posterize");
    expect(registry.get("source")).toBe(sourceNode);
    expect(registry.list().map((node) => node.type)).toEqual(["source", TYPE]);
  });
});
