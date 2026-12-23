import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION } from "@hexlode/format";
import { line, NEW_PIPELINE } from "#/features/pipelines/templates";
import { createStudioStore } from "#/features/studio/studio-store";

/** A store with only the Files node on the canvas. */
function filesOnly(now?: () => number) {
  const store = createStudioStore(productRegistry, now);
  store.load({ name: "Untitled pipeline", pipeline: line([["files", "files"]]) });
  return store;
}

const at = { x: 0, y: 0 };

describe("studio store", () => {
  it("adds nodes with default settings and allows only one Files node", () => {
    const store = filesOnly();
    const id = store.addNode("resize", at);
    expect(store.getState().pipeline.nodes.find((node) => node.id === id)?.settings).toEqual({});
    expect(store.addNode("files", at)).toBeNull();
    expect(store.getState().pipeline.nodes.filter((node) => node.type === "files")).toHaveLength(1);
  });

  it("connects compatible nodes, labels narrowing ones and refuses the rest", () => {
    const store = filesOnly();
    const convert = store.addNode("convert", at) as string;
    const optimize = store.addNode("optimize-png", at) as string;
    expect(store.connect({ source: "files", sourcePort: "out", target: convert })).toEqual({
      status: "ok",
    });
    expect(store.connect({ source: convert, sourcePort: "out", target: optimize })).toMatchObject({
      status: "refused",
      message: "Optimize PNG needs PNG images. Add Convert to PNG before it.",
    });
    expect(store.connect({ source: "files", sourcePort: "out", target: optimize })).toMatchObject({
      status: "narrows",
      label: "PNG only",
    });
    expect(store.getState().pipeline.connections).toHaveLength(2);
    expect(store.getState().checks[store.getState().pipeline.connections[1].id]).toMatchObject({
      status: "narrows",
    });
  });

  it("removes a node with its connections but never removes Files", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", at) as string;
    store.connect({ source: "files", sourcePort: "out", target: resize });
    store.removeNodes(["files", resize]);
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toEqual(["files"]);
    expect(store.getState().pipeline.connections).toEqual([]);
  });

  it("undoes and redoes changes", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", at) as string;
    store.updateSettings(resize, { mode: "percent", percent: 25 });
    store.undo();
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({});
    store.undo();
    expect(store.getState().pipeline.nodes).toHaveLength(1);
    store.redo();
    store.redo();
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({
      mode: "percent",
      percent: 25,
    });
    expect(store.getState().canRedo).toBe(false);
  });

  it("folds quick settings edits of one node into one undo step", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", at) as string;
    store.updateSettings(resize, { percent: 10 });
    store.updateSettings(resize, { percent: 20 });
    store.updateSettings(resize, { percent: 30 });
    store.undo();
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.settings).toEqual({});
  });

  it("refreshes connection checks when settings change what a node produces", () => {
    const store = filesOnly();
    const convert = store.addNode("convert", at) as string;
    const optimize = store.addNode("optimize-png", at) as string;
    store.updateSettings(convert, { format: "png" });
    store.connect({ source: "files", sourcePort: "out", target: convert });
    store.connect({ source: convert, sourcePort: "out", target: optimize });
    store.updateSettings(convert, { format: "webp" });
    const connection = store.getState().pipeline.connections.find((c) => c.target === optimize);
    expect(store.getState().checks[connection?.id as string]).toMatchObject({ status: "refused" });
  });

  it("marks the pipeline dirty until it is saved", () => {
    const store = filesOnly();
    expect(store.getState().dirty).toBe(false);
    store.addNode("inspect", at);
    expect(store.getState().dirty).toBe(true);
    store.markSaved("id-1", "Mine");
    expect(store.getState()).toMatchObject({ dirty: false, savedId: "id-1", name: "Mine" });
  });

  it("duplicates a node with its settings as one undo step, but never Files", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", { x: 100, y: 40 }) as string;
    store.updateSettings(resize, { mode: "percent", percent: 25 });
    const copy = store.duplicateNode(resize) as string;
    const node = store.getState().pipeline.nodes.find((candidate) => candidate.id === copy);
    expect(node).toMatchObject({
      type: "resize",
      settings: { mode: "percent", percent: 25 },
      position: { x: 140, y: 80 },
    });
    expect(store.getState().selectedNodeId).toBe(copy);
    store.undo();
    expect(store.getState().pipeline.nodes.map((candidate) => candidate.id)).toEqual(["files", resize]);
    expect(store.duplicateNode("files")).toBeNull();
  });

  it("adds a node connected after another as one undo step", () => {
    const store = filesOnly();
    const output = store.addNodeAfter("output", "files", { x: 300, y: 0 });
    expect(output).toMatchObject({ check: { status: "ok" } });
    expect(store.getState().pipeline.connections).toEqual([
      { id: `files-out-${output?.id}`, source: "files", sourcePort: "out", target: output?.id },
    ]);
    store.undo();
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toEqual(["files"]);
    expect(store.getState().pipeline.connections).toEqual([]);
  });

  it("keeps a node added after another unconnected when the connection is refused", () => {
    const store = filesOnly();
    const convert = store.addNode("convert", at) as string;
    store.updateSettings(convert, { format: "webp" });
    const optimize = store.addNodeAfter("optimize-png", convert, at);
    expect(optimize).toMatchObject({ check: { status: "refused" } });
    expect(store.getState().pipeline.nodes.map((node) => node.type)).toContain("optimize-png");
    expect(store.getState().pipeline.connections).toEqual([]);
  });

  it("disconnects every connection of a node", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", at) as string;
    const output = store.addNode("output", at) as string;
    store.connect({ source: "files", sourcePort: "out", target: resize });
    store.connect({ source: resize, sourcePort: "out", target: output });
    store.disconnectNode(resize);
    expect(store.getState().pipeline.connections).toEqual([]);
    store.undo();
    expect(store.getState().pipeline.connections).toHaveLength(2);
  });

  it("loads a pipeline as unsaved when asked, so a restored draft shows it has changes", () => {
    const store = filesOnly();
    store.load({ name: "Shop", pipeline: store.getState().pipeline }, "saved-1", { dirty: true });
    expect(store.getState()).toMatchObject({ savedId: "saved-1", dirty: true, canUndo: false });
  });

  it("adds a node after a Filter from its first output, or from the output asked for", () => {
    const store = filesOnly();
    const filter = store.addNodeAfter("filter", "files", at)?.id as string;
    const first = store.addNodeAfter("resize", filter, at);
    expect(first).toMatchObject({ check: { status: "ok" } });
    const other = store.addNodeAfter("output", filter, at, "else");
    expect(other).toMatchObject({ check: { status: "ok" } });
    expect(store.getState().pipeline.connections.filter((connection) => connection.source === filter)).toEqual([
      {
        id: `${filter}-rule-1-${first?.id}`,
        source: filter,
        sourcePort: "rule-1",
        target: first?.id,
      },
      { id: `${filter}-else-${other?.id}`, source: filter, sourcePort: "else", target: other?.id },
    ]);
  });

  it("removes nodes and connections together as one undo step", () => {
    const store = filesOnly();
    const resize = store.addNodeAfter("resize", "files", at)?.id as string;
    const output = store.addNodeAfter("output", resize, at)?.id as string;
    const [toResize] = store.getState().pipeline.connections;
    store.removeElements({ nodes: [output], connections: [toResize.id] });
    expect(store.getState().pipeline.nodes.map((node) => node.id)).toEqual(["files", resize]);
    expect(store.getState().pipeline.connections).toEqual([]);
    store.undo();
    expect(store.getState().pipeline.nodes).toHaveLength(3);
    expect(store.getState().pipeline.connections).toHaveLength(2);
  });

  it("keeps a selection of several nodes, with the inspector on one of them", () => {
    const store = filesOnly();
    const a = store.addNode("resize", at) as string;
    const b = store.addNode("convert", at) as string;
    expect(store.getState()).toMatchObject({ selectedNodeIds: [b], selectedNodeId: b });
    store.setSelection([a, b]);
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a, b], selectedNodeId: b });
    store.setSelection([a]);
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a], selectedNodeId: a });
    store.setSelection([a, b, "missing"], a);
    expect(store.getState()).toMatchObject({ selectedNodeIds: [a, b], selectedNodeId: a });
    store.removeNodes([a]);
    expect(store.getState()).toMatchObject({ selectedNodeIds: [b], selectedNodeId: b });
    store.select(null);
    expect(store.getState()).toMatchObject({ selectedNodeIds: [], selectedNodeId: null });
  });

  it("duplicates the selected nodes with the connections between them, as one undo step", () => {
    const store = filesOnly();
    const resize = store.addNodeAfter("resize", "files", { x: 0, y: 0 })?.id as string;
    const output = store.addNodeAfter("output", resize, { x: 200, y: 0 })?.id as string;
    const copies = store.duplicateNodes(["files", resize, output]);
    expect(copies).toHaveLength(2);
    const { pipeline, selectedNodeIds } = store.getState();
    expect(selectedNodeIds).toEqual(copies);
    expect(pipeline.nodes.filter((node) => copies.includes(node.id))).toMatchObject([
      { type: "resize", position: { x: 40, y: 40 } },
      { type: "output", position: { x: 240, y: 40 } },
    ]);
    expect(pipeline.connections.filter((c) => copies.includes(c.target))).toMatchObject([
      { source: copies[0], sourcePort: "out", target: copies[1] },
    ]);
    store.undo();
    expect(store.getState().pipeline.nodes).toHaveLength(3);
  });

  it("copies the selection as a pipeline file and pastes it with new ids as one undo step", () => {
    const store = filesOnly();
    const resize = store.addNodeAfter("resize", "files", { x: 0, y: 0 })?.id as string;
    store.updateSettings(resize, { mode: "percent", percent: 25 });
    const output = store.addNodeAfter("output", resize, { x: 200, y: 0 })?.id as string;
    store.setSelection(["files", resize, output]);
    const text = store.copySelection() as string;
    const file = JSON.parse(text);
    expect(file).toMatchObject({ format: PIPELINE_FILE_FORMAT, version: PIPELINE_FILE_VERSION });
    // Files is never copied, and only connections inside the selection travel with it.
    expect(file.pipeline.nodes.map((node: { id: string }) => node.id)).toEqual([resize, output]);
    expect(file.pipeline.connections).toHaveLength(1);

    const pasted = store.paste(text);
    expect(pasted).toHaveLength(2);
    expect(pasted).not.toContain(resize);
    const { pipeline } = store.getState();
    expect(pipeline.nodes.filter((node) => pasted.includes(node.id))).toMatchObject([
      { type: "resize", settings: { mode: "percent", percent: 25 }, position: { x: 40, y: 40 } },
      { type: "output", position: { x: 240, y: 40 } },
    ]);
    expect(pipeline.connections.filter((c) => pasted.includes(c.source))).toEqual([
      {
        id: `${pasted[0]}-out-${pasted[1]}`,
        source: pasted[0],
        sourcePort: "out",
        target: pasted[1],
      },
    ]);
    expect(store.getState().selectedNodeIds).toEqual(pasted);
    // A second paste of the same nodes lands further along, not on top of the first.
    const again = store.paste(text);
    expect(store.getState().pipeline.nodes.find((node) => node.id === again[0])?.position).toEqual({
      x: 80,
      y: 80,
    });
    store.undo();
    store.undo();
    expect(store.getState().pipeline.nodes).toHaveLength(3);
  });

  it("pastes nothing from text that is not a pipeline file, and drops a pasted Files node", () => {
    const store = filesOnly();
    expect(store.paste("hello")).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
    const text = JSON.stringify({
      format: "hexlode-pipeline",
      version: 1,
      name: "Clip",
      pipeline: {
        nodes: [
          { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
          { id: "r", type: "resize", settings: {}, position: { x: 200, y: 0 } },
        ],
        connections: [{ id: "c", source: "files", sourcePort: "out", target: "r" }],
      },
    });
    const pasted = store.paste(text);
    expect(pasted).toHaveLength(1);
    expect(store.getState().pipeline.nodes.filter((node) => node.type === "files")).toHaveLength(1);
    expect(store.getState().pipeline.connections).toEqual([]);
  });

  it("says which node types each output can feed, for adding a node at the pointer", () => {
    const store = filesOnly();
    const afterFiles = store.checksAfter("files", "out");
    expect(afterFiles.resize).toEqual({ status: "ok" });
    expect(afterFiles["optimize-png"]).toMatchObject({ status: "narrows", label: "PNG only" });
    // Files starts a pipeline, so nothing can feed it.
    expect(afterFiles.files).toBeUndefined();

    const convert = store.addNodeAfter("convert", "files", at)?.id as string;
    store.updateSettings(convert, { format: "webp" });
    expect(store.checksAfter(convert)["optimize-png"]).toMatchObject({
      status: "refused",
      message: "Optimize PNG needs PNG images. Add Convert to PNG before it.",
    });
    // Asking changes nothing.
    expect(store.getState().pipeline.nodes).toHaveLength(2);
  });

  it("tells the outputs of a Filter apart when it says what they can feed", () => {
    const store = filesOnly();
    const filter = store.addNodeAfter("filter", "files", at)?.id as string;
    // The first rule passes PNG images only; everything else passes the other formats.
    expect(store.checksAfter(filter, "rule-1")["optimize-png"]).toEqual({ status: "ok" });
    expect(store.checksAfter(filter, "else")["optimize-png"]).toMatchObject({
      status: "refused",
    });
    expect(store.checksAfter(filter)["optimize-png"]).toEqual({ status: "ok" });
    const added = store.addNodeAfter("optimize-png", filter, at, "else");
    expect(added).toMatchObject({ check: { status: "refused" } });
    expect(store.getState().pipeline.connections.filter((connection) => connection.source === filter)).toEqual([]);
  });

  it("inserts a node into a connection as one undo step", () => {
    const store = filesOnly();
    const output = store.addNodeAfter("output", "files", { x: 400, y: 0 })?.id as string;
    const [connection] = store.getState().pipeline.connections;
    const resize = store.addNode("resize", { x: 200, y: 0 }) as string;
    const before = store.getState().pipeline;
    expect(store.insertNode(connection.id, resize)).toEqual({ status: "ok" });
    expect(store.getState().pipeline.connections).toEqual([
      { id: `files-out-${resize}`, source: "files", sourcePort: "out", target: resize },
      { id: `${resize}-out-${output}`, source: resize, sourcePort: "out", target: output },
    ]);
    store.undo();
    expect(store.getState().pipeline).toEqual(before);
  });

  it("makes room for an inserted node in the same undo step", () => {
    const store = filesOnly();
    const output = store.addNodeAfter("output", "files", { x: 300, y: 0 })?.id as string;
    const [connection] = store.getState().pipeline.connections;
    const resize = store.addNode("resize", { x: 150, y: 0 }) as string;
    const before = store.getState().pipeline;
    store.insertNode(connection.id, resize, {
      room: { defaultSize: { width: 224, height: 80 }, gap: 60, grid: 20 },
    });
    const positionOf = (id: string) => store.getState().pipeline.nodes.find((n) => n.id === id)?.position;
    expect(positionOf(resize)).toEqual({ x: 300, y: 0 });
    expect(positionOf(output)).toEqual({ x: 600, y: 0 });
    store.undo();
    expect(store.getState().pipeline).toEqual(before);
  });

  it("inserts a dragged node with its move as one undo step", () => {
    const store = filesOnly();
    store.addNodeAfter("output", "files", { x: 400, y: 0 });
    const [connection] = store.getState().pipeline.connections;
    const resize = store.addNode("resize", { x: 0, y: 300 }) as string;
    const before = store.getState().pipeline;
    store.moveNodes({ [resize]: { x: 200, y: 0 } });
    store.insertNode(connection.id, resize, { before });
    expect(store.getState().pipeline.nodes.find((node) => node.id === resize)?.position).toEqual({
      x: 200,
      y: 0,
    });
    store.undo();
    expect(store.getState().pipeline).toEqual(before);
  });

  it("inserts a Filter from its first output and refuses halves that do not fit", () => {
    const store = filesOnly();
    const output = store.addNodeAfter("output", "files", at)?.id as string;
    const [toOutput] = store.getState().pipeline.connections;
    const filter = store.addNode("filter", at) as string;
    store.insertNode(toOutput.id, filter);
    expect(store.getState().pipeline.connections.map((connection) => connection.id)).toEqual([
      `files-out-${filter}`,
      `${filter}-rule-1-${output}`,
    ]);

    // Convert to WebP after Files cannot feed Optimize PNG: nothing changes.
    const store2 = filesOnly();
    const convert = store2.addNodeAfter("convert", "files", at)?.id as string;
    store2.updateSettings(convert, { format: "webp" });
    store2.addNodeAfter("output", convert, at);
    const toEnd = store2.getState().pipeline.connections[1];
    const optimize = store2.addNode("optimize-png", at) as string;
    const before = store2.getState().pipeline;
    expect(store2.checkInsert(toEnd.id, optimize)).toMatchObject({ status: "refused" });
    expect(store2.insertNode(toEnd.id, optimize)).toMatchObject({
      status: "refused",
      message: "Optimize PNG needs PNG images. Add Convert to PNG before it.",
    });
    expect(store2.getState().pipeline).toBe(before);
  });

  it("refuses to insert a node that is already connected, or Files", () => {
    const store = filesOnly();
    const resize = store.addNodeAfter("resize", "files", at)?.id as string;
    store.addNodeAfter("output", resize, at);
    const [, toOutput] = store.getState().pipeline.connections;
    expect(store.insertNode(toOutput.id, resize)).toMatchObject({ status: "refused" });
    expect(store.insertNode(toOutput.id, "files")).toMatchObject({ status: "refused" });
    expect(store.insertNode("missing", resize)).toMatchObject({ status: "refused" });
  });

  it("adds a new node into a connection as one undo step", () => {
    const store = filesOnly();
    const output = store.addNodeAfter("output", "files", at)?.id as string;
    const [connection] = store.getState().pipeline.connections;
    const before = store.getState().pipeline;
    const added = store.addNodeInto("rotate", connection.id, { x: 100, y: 0 });
    expect(added?.check).toEqual({ status: "ok" });
    expect(store.getState().pipeline.connections.map((c) => [c.source, c.target])).toEqual([
      ["files", added?.id],
      [added?.id, output],
    ]);
    expect(store.getState().selectedNodeIds).toEqual([added?.id]);
    store.undo();
    expect(store.getState().pipeline).toEqual(before);
  });

  it("moves nodes to new places as one undo step", () => {
    const store = filesOnly();
    const resize = store.addNode("resize", at) as string;
    const before = store.getState().pipeline;
    store.placeNodes({ [resize]: { x: 300, y: 40 }, files: { x: 0, y: 40 } });
    expect(store.getState().pipeline.nodes.map((node) => node.position)).toEqual([
      { x: 0, y: 40 },
      { x: 300, y: 40 },
    ]);
    store.undo();
    expect(store.getState().pipeline).toEqual(before);
    // Nothing to move records nothing.
    store.placeNodes({ [resize]: { x: 0, y: 0 } });
    expect(store.getState().canRedo).toBe(true);
  });
});

/** A new Studio: Files connected to Output. */
function started() {
  const store = createStudioStore(productRegistry);
  store.load(NEW_PIPELINE);
  return store;
}

const links = (store: ReturnType<typeof started>) =>
  store.getState().pipeline.connections.map((connection) => [connection.source, connection.target]);
const placeOf = (store: ReturnType<typeof started>, id: string) =>
  store.getState().pipeline.nodes.find((node) => node.id === id)?.position;

describe("adding from the library", () => {
  const room = { defaultSize: { width: 224, height: 80 }, gap: 60, grid: 20 };

  it("puts a node into the one connection to Output, with room made, as one undo step", () => {
    const store = started();
    const resize = store.addFromLibrary("resize", at, room) as string;
    expect(links(store)).toEqual([
      ["files", resize],
      [resize, "output"],
    ]);
    expect(placeOf(store, resize)).toEqual({ x: 300, y: 0 });
    expect(placeOf(store, "output")).toEqual({ x: 600, y: 0 });
    expect(store.getState().selectedNodeIds).toEqual([resize]);
    store.undo();
    expect(store.getState().pipeline).toEqual(NEW_PIPELINE.pipeline);
  });

  it("grows the chain while the node it added stays selected", () => {
    const store = started();
    const resize = store.addFromLibrary("resize", at, room) as string;
    const convert = store.addFromLibrary("convert", at, room) as string;
    expect(links(store)).toEqual([
      ["files", resize],
      [resize, convert],
      [convert, "output"],
    ]);
  });

  it("leaves the node on its own when another node is selected", () => {
    const store = started();
    store.select("files");
    const resize = store.addFromLibrary("resize", { x: 40, y: 200 }, room) as string;
    expect(links(store)).toEqual([["files", "output"]]);
    expect(placeOf(store, resize)).toEqual({ x: 40, y: 200 });
  });

  it("leaves the node on its own when more than one connection leads to an Output", () => {
    const store = started();
    store.addNodeAfter("output", "files", { x: 300, y: 200 });
    store.select(null);
    store.addFromLibrary("resize", at, room);
    expect(links(store).filter(([, target]) => target.startsWith("resize"))).toEqual([]);
    expect(links(store)).toHaveLength(2);
  });

  it("adds a node the connection refuses where it would have gone otherwise", () => {
    const store = started();
    // Optimize PNG cannot take the JPEG files Convert is then set to make.
    const convert = store.addFromLibrary("convert", at, room) as string;
    store.updateSettings(convert, { format: "jpeg" });
    const optimize = store.addFromLibrary("optimize-png", { x: 40, y: 200 }, room) as string;
    expect(placeOf(store, optimize)).toEqual({ x: 40, y: 200 });
    expect(links(store)).toEqual([
      ["files", convert],
      [convert, "output"],
    ]);
  });

  it("never puts an Output in front of an Output", () => {
    const store = started();
    store.addFromLibrary("output", { x: 40, y: 200 }, room);
    expect(links(store)).toEqual([["files", "output"]]);
    expect(store.getState().pipeline.nodes).toHaveLength(3);
  });
});

describe("nudging nodes", () => {
  it("moves nodes by a step and folds quick nudges into one undo step", () => {
    let time = 0;
    const store = filesOnly(() => time);
    const resize = store.addNode("resize", { x: 100, y: 100 }) as string;
    const position = () => store.getState().pipeline.nodes.find((node) => node.id === resize)?.position;
    store.nudgeNodes([resize], { x: 20, y: 0 });
    time += 100;
    store.nudgeNodes([resize], { x: 0, y: -100 });
    expect(position()).toEqual({ x: 120, y: 0 });
    store.undo();
    expect(position()).toEqual({ x: 100, y: 100 });
    store.redo();
    time += 5000;
    store.nudgeNodes([resize], { x: 20, y: 0 });
    store.undo();
    expect(position()).toEqual({ x: 120, y: 0 });
    // With nothing selected, nothing moves.
    store.nudgeNodes([], { x: 20, y: 0 });
    expect(store.getState().canRedo).toBe(true);
  });

  it("keeps the tool it was loaded with while the pipeline changes", () => {
    const store = createStudioStore(productRegistry);
    const template = TEMPLATES.find((candidate) => candidate.id === "blank");
    if (!template) throw new Error("missing template");
    const tool = { title: "Blank tool", pinned: [] };
    store.load({ name: "With tool", pipeline: template.pipeline, tool });
    store.addNode("resize", at);
    store.rename("Renamed");
    expect(store.named()).toEqual({ name: "Renamed", pipeline: store.getState().pipeline, tool });
    store.load({ name: "Plain", pipeline: template.pipeline });
    expect(store.named()).toEqual({ name: "Plain", pipeline: template.pipeline });
  });
});
