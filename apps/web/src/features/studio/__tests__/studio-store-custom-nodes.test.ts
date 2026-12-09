import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { INVERT_MANIFEST } from "@hexlode/core/testing/wasm-modules";
import { customNodeManifestSchema } from "@hexlode/format";
import { TEMPLATES } from "#/features/pipelines/templates";
import { createStudioStore } from "#/features/studio/studio-store";

const SHA = "a".repeat(64);
const TYPE = `custom:${SHA}`;
const MANIFEST = customNodeManifestSchema.parse(INVERT_MANIFEST);
const CHOICE = { id: "invert@1.0.0", sha256: SHA, manifest: MANIFEST };
const at = { x: 0, y: 0 };

function blank() {
  const store = createStudioStore(productRegistry);
  const template = TEMPLATES.find((candidate) => candidate.id === "blank");
  if (!template) throw new Error("missing template");
  store.load({ name: "Untitled pipeline", pipeline: template.pipeline });
  return store;
}

const listed = { customNodes: [{ id: "invert@1.0.0", sha256: SHA }] };

describe("studio store: custom nodes", () => {
  it("adds a custom node with its manifest’s defaults and lists its module", () => {
    const store = blank();
    const id = store.addCustomNode(CHOICE, at);
    const node = store.getState().pipeline.nodes.find((candidate) => candidate.id === id);
    expect(node).toMatchObject({ type: TYPE, settings: { strength: 1 } });
    expect(id).toMatch(/^custom-\d+$/);
    expect(store.getState().requires).toEqual(listed);
    expect(store.named().requires).toEqual(listed);
    expect(store.getState().customNodes[SHA]?.name).toBe("Invert");
    expect(store.getState().registry.get(TYPE)?.label).toBe("Invert");
    expect(store.connect({ source: "files", sourcePort: "out", target: id as string })).toEqual({ status: "ok" });
  });

  it("checks a custom node’s settings against its manifest", () => {
    const store = blank();
    const id = store.addCustomNode(CHOICE, at) as string;
    store.updateSettings(id, { strength: 0.25 });
    store.updateSettings(id, { strength: 4 });
    store.updateSettings(id, { glow: true });
    expect(store.getState().pipeline.nodes.find((node) => node.id === id)?.settings).toEqual({ strength: 0.25 });
  });

  it("drops the module when its last node goes, and undo brings both back", () => {
    const store = blank();
    const first = store.addCustomNode(CHOICE, at) as string;
    const second = store.addCustomNode(CHOICE, at) as string;
    expect(store.getState().requires).toEqual(listed);

    store.removeNodes([first]);
    expect(store.getState().requires).toEqual(listed);
    store.removeNodes([second]);
    expect(store.getState().requires).toBeUndefined();
    expect(store.named()).not.toHaveProperty("requires");

    store.undo();
    expect(store.getState().pipeline.nodes.some((node) => node.id === second)).toBe(true);
    expect(store.getState().requires).toEqual(listed);
    store.redo();
    expect(store.getState().requires).toBeUndefined();

    store.undo();
    store.undo();
    expect(store.getState().pipeline.nodes.filter((node) => node.type === TYPE)).toHaveLength(2);
    expect(store.getState().requires).toEqual(listed);
    store.undo();
    store.undo();
    expect(store.getState().pipeline.nodes.some((node) => node.type === TYPE)).toBe(false);
    expect(store.getState().requires).toBeUndefined();
  });

  it("adds a known custom node again by its type, from quick add", () => {
    const store = blank();
    store.addCustomNode(CHOICE, at);
    const again = store.addNode(TYPE, at);
    expect(store.getState().pipeline.nodes.find((node) => node.id === again)?.settings).toEqual({ strength: 1 });
    expect(store.getState().requires?.customNodes).toHaveLength(1);
  });

  it("refuses a custom node it cannot say where to get", () => {
    const store = blank();
    expect(store.addNode(`custom:${"b".repeat(64)}`, at)).toBeNull();
    expect(store.getState().pipeline.nodes.some((node) => node.type.startsWith("custom:"))).toBe(false);
    expect(store.getState().canUndo).toBe(false);
  });

  it("copies custom nodes with their modules, so they paste into another pipeline", () => {
    const source = blank();
    const id = source.addCustomNode(CHOICE, at) as string;
    source.select(id);
    const text = source.copySelection();
    expect(JSON.parse(text ?? "{}").requires).toEqual(listed);

    const target = blank();
    const [pasted] = target.paste(text ?? "");
    expect(target.getState().pipeline.nodes.find((node) => node.id === pasted)?.type).toBe(TYPE);
    expect(target.getState().requires).toEqual(listed);
    target.undo();
    expect(target.getState().requires).toBeUndefined();
  });

  it("learns what custom nodes of an opened file are without an undo step", () => {
    const store = createStudioStore(productRegistry);
    store.load({
      name: "Opened",
      pipeline: {
        nodes: [
          { id: "files", type: "files", settings: {}, position: at },
          { id: "glow", type: TYPE, settings: { strength: 0.5 }, position: at },
        ],
        connections: [{ id: "c", source: "files", sourcePort: "out", target: "glow" }],
      },
      requires: listed,
    });
    expect(store.getState().registry.get(TYPE)?.label).toBe("Custom node");
    expect(store.undescribedCustomNodes()).toEqual(listed.customNodes);

    store.describeCustomNodes([{ sha256: SHA, manifest: MANIFEST }]);
    expect(store.undescribedCustomNodes()).toEqual([]);
    expect(store.getState().registry.get(TYPE)?.label).toBe("Invert");
    expect(store.getState().customNodes[SHA]).toEqual(MANIFEST);
    expect(store.getState().canUndo).toBe(false);
  });
});
