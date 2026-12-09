import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import type { Pipeline } from "@hexlode/format";

import { createStudioStore } from "#/features/studio/studio-store";

const BEFORE: Pipeline = {
  nodes: [
    { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
    { id: "resize", type: "resize", settings: { width: 800 }, position: { x: 200, y: 0 } },
    { id: "output", type: "output", settings: {}, position: { x: 400, y: 0 } },
  ],
  connections: [
    { id: "files-out-resize", source: "files", sourcePort: "out", target: "resize" },
    { id: "resize-out-output", source: "resize", sourcePort: "out", target: "output" },
  ],
};

const COMPOSED: Pipeline = {
  nodes: [
    { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
    { id: "resize-2", type: "resize", settings: { width: 1600 }, position: { x: 200, y: 0 } },
    { id: "output", type: "output", settings: {}, position: { x: 400, y: 0 } },
  ],
  connections: [
    { id: "files-out-resize-2", source: "files", sourcePort: "out", target: "resize-2" },
    { id: "resize-2-out-output", source: "resize-2", sourcePort: "out", target: "output" },
  ],
};

function studio() {
  const store = createStudioStore(productRegistry);
  store.load({
    name: "Shop photos",
    pipeline: BEFORE,
    tool: { title: "Shop photos", pinned: [{ node: "resize", setting: "width" }] },
  });
  return store;
}

describe("studio store: replacing the pipeline", () => {
  it("replaces the pipeline and the tool as one undo step, and undo brings back both", () => {
    const store = studio();
    store.select("resize");
    const tool = { title: "Big photos", pinned: [{ node: "resize-2", setting: "width" }] };

    store.replacePipeline({ pipeline: COMPOSED, tool });

    const after = store.getState();
    expect(after.pipeline).toEqual(COMPOSED);
    expect(after.tool).toEqual(tool);
    expect(after.name).toBe("Shop photos");
    expect(after.dirty).toBe(true);
    expect(after.canUndo).toBe(true);
    expect(after.selectedNodeIds).toEqual([]);
    expect(after.selectedNodeId).toBeNull();
    expect(Object.keys(after.checks).toSorted()).toEqual(["files-out-resize-2", "resize-2-out-output"]);

    store.undo();
    expect(store.getState().pipeline).toEqual(BEFORE);
    expect(store.getState().tool).toEqual({
      title: "Shop photos",
      pinned: [{ node: "resize", setting: "width" }],
    });
    expect(store.getState().canUndo).toBe(false);

    store.redo();
    expect(store.getState().pipeline).toEqual(COMPOSED);
    expect(store.getState().tool).toEqual(tool);
  });

  it("keeps the earlier undo history", () => {
    const store = studio();
    store.updateSettings("resize", { width: 640 });
    store.replacePipeline({ pipeline: COMPOSED });

    expect(store.getState().tool).toBeUndefined();
    store.undo();
    expect(store.getState().pipeline.nodes.find((node) => node.id === "resize")?.settings).toEqual({
      width: 640,
    });
    store.undo();
    expect(store.getState().pipeline).toEqual(BEFORE);
  });

  it("renames when given a name, and drops pins of settings the new pipeline lacks", () => {
    const store = createStudioStore(productRegistry);
    store.load({ name: "Untitled pipeline", pipeline: { nodes: [], connections: [] } });

    store.replacePipeline({
      pipeline: COMPOSED,
      tool: {
        title: "Big photos",
        pinned: [
          { node: "resize-2", setting: "width" },
          { node: "gone", setting: "width" },
        ],
      },
      name: "Big photos",
    });

    expect(store.getState().name).toBe("Big photos");
    expect(store.getState().tool?.pinned).toEqual([{ node: "resize-2", setting: "width" }]);
    store.undo();
    expect(store.getState().pipeline.nodes).toEqual([]);
    expect(store.getState().tool).toBeUndefined();
  });
});
