import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { exportPipelineFile, importPipelineFile, pipelineLinkPayload, readPipelineLink } from "@hexlode/format";

import { createPipelineStore, type KeyValueStorage } from "#/features/pipelines/storage";
import { createStudioStore } from "#/features/studio/studio-store";

function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

/** Files → Resize → Output, with the resize node's id. */
function studio() {
  const store = createStudioStore(productRegistry);
  store.load({
    name: "Shop photos",
    pipeline: {
      nodes: [
        { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
        { id: "output", type: "output", settings: {}, position: { x: 400, y: 0 } },
      ],
      connections: [],
    },
  });
  const resize = store.addNodeAfter("resize", "files", { x: 200, y: 0 })?.id;
  if (!resize) throw new Error("Resize was not added");
  store.connect({ source: resize, sourcePort: "out", target: "output" });
  return { store, resize };
}

describe("studio store: the tool", () => {
  it("pins a setting as one undo step and makes the tool after the pipeline", () => {
    const { store, resize } = studio();
    expect(store.getState().tool).toBeUndefined();
    expect(store.togglePin(resize, "width")).toBe(true);
    expect(store.getState().tool).toEqual({ title: "Shop photos", pinned: [{ node: resize, setting: "width" }] });
    expect(store.getState().dirty).toBe(true);
    store.undo();
    expect(store.getState().tool).toBeUndefined();
    store.redo();
    expect(store.getState().tool?.pinned).toEqual([{ node: resize, setting: "width" }]);
    expect(store.togglePin(resize, "width")).toBe(false);
    expect(store.getState().tool?.pinned).toEqual([]);
  });

  it("refuses pins of settings a node does not have", () => {
    const { store, resize } = studio();
    expect(store.togglePin(resize, "colour")).toBe(false);
    expect(store.togglePin("missing", "width")).toBe(false);
    expect(store.getState().tool).toBeUndefined();
    expect(store.getState().canUndo).toBe(true);
    store.undo();
    // The only undo step left is the connection: pinning nothing recorded nothing.
    expect(store.getState().pipeline.connections.some((connection) => connection.target === "output")).toBe(false);
  });

  it("drops a node's pins with the node, and undo brings both back", () => {
    const { store, resize } = studio();
    store.togglePin(resize, "width");
    store.labelPin(resize, "width", "Width in pixels");
    store.removeNodes([resize]);
    expect(store.getState().tool?.pinned).toEqual([]);
    expect(store.named().tool?.pinned).toEqual([]);
    store.undo();
    expect(store.getState().tool?.pinned).toEqual([{ node: resize, setting: "width", label: "Width in pixels" }]);
  });

  it("sets the title and description, and removes the tool", () => {
    const { store, resize } = studio();
    store.describeTool({ title: "Resize for the shop", description: "Pick a width." });
    store.togglePin(resize, "width");
    expect(store.getState().tool).toEqual({
      title: "Resize for the shop",
      description: "Pick a width.",
      pinned: [{ node: resize, setting: "width" }],
    });
    store.removeTool();
    expect(store.named().tool).toBeUndefined();
    store.undo();
    expect(store.getState().tool?.title).toBe("Resize for the shop");
  });

  it("keeps pins through save, the pipeline file and a pipeline link", async () => {
    const { store, resize } = studio();
    store.togglePin(resize, "width");
    store.labelPin(resize, "width", "Width");
    store.togglePin(resize, "allowUpscale");
    const saved = createPipelineStore(memoryStorage()).save(store.named());
    const tool = {
      title: "Shop photos",
      pinned: [
        { node: resize, setting: "width", label: "Width" },
        { node: resize, setting: "allowUpscale" },
      ],
    };
    expect(saved.tool).toEqual(tool);
    const reopened = createStudioStore(productRegistry);
    reopened.load(importPipelineFile(exportPipelineFile(saved), productRegistry));
    expect(reopened.getState().tool).toEqual(tool);
    const linked = await readPipelineLink(await pipelineLinkPayload(reopened.named()), productRegistry);
    expect(linked.tool).toEqual(tool);

    // Unpinned, the link no longer carries the pin.
    reopened.togglePin(resize, "allowUpscale");
    const unpinned = await readPipelineLink(await pipelineLinkPayload(reopened.named()), productRegistry);
    expect(unpinned.tool?.pinned).toEqual([{ node: resize, setting: "width", label: "Width" }]);
  });
});
