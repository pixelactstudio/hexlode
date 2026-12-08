import { describe, expect, it } from "vite-plus/test";

import { chain } from "@hexlode/core/testing";
import { sameGraph } from "#/features/pipelines/graph";

describe("same graph", () => {
  it("ignores where nodes sit on the canvas", () => {
    const pipeline = chain(["resize", { mode: "percent", percent: 50 }]);
    const moved = {
      ...pipeline,
      nodes: pipeline.nodes.map((node) => ({ ...node, position: { x: 999, y: 999 } })),
    };
    expect(sameGraph(pipeline, moved)).toBe(true);
  });

  it("compares settings by value, so an undo that restores them counts as the same", () => {
    const pipeline = chain(["resize", { mode: "percent", percent: 50 }]);
    expect(sameGraph(pipeline, structuredClone(pipeline))).toBe(true);
  });

  it("sees changed settings, nodes and connections", () => {
    const pipeline = chain(["resize", { mode: "percent", percent: 50 }]);
    const settings = structuredClone(pipeline);
    settings.nodes[1].settings = { mode: "percent", percent: 25 };
    expect(sameGraph(pipeline, settings)).toBe(false);
    const type = structuredClone(pipeline);
    type.nodes[1].type = "convert";
    expect(sameGraph(pipeline, type)).toBe(false);
    const fewer = { ...pipeline, nodes: pipeline.nodes.slice(0, -1) };
    expect(sameGraph(pipeline, fewer)).toBe(false);
    const rewired = structuredClone(pipeline);
    rewired.connections[0].sourcePort = "other";
    expect(sameGraph(pipeline, rewired)).toBe(false);
    const unwired = { ...pipeline, connections: pipeline.connections.slice(1) };
    expect(sameGraph(pipeline, unwired)).toBe(false);
  });
});
