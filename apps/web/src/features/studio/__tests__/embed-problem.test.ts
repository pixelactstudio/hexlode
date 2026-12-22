import { describe, expect, it } from "vite-plus/test";

import type { NamedPipeline } from "@hexlode/format";

import { embedProblem } from "#/features/studio/embed-snippet";

function pipeline(types: string[]): NamedPipeline {
  const nodes = types.map((type, index) => ({
    id: `n${index}`,
    type,
    settings: {},
    position: { x: index * 200, y: 0 },
  }));
  const connections = nodes.slice(1).map((node, index) => ({
    id: `c${index}`,
    source: nodes[index]?.id ?? "",
    sourcePort: "out",
    target: node.id,
  }));
  return { name: "Embed", pipeline: { nodes, connections } };
}

describe("what Drop can embed", () => {
  it("accepts a pipeline of built-in nodes from Files to Output", () => {
    expect(embedProblem(pipeline(["files", "resize", "output"]))).toBeNull();
  });

  it("refuses a pipeline without an Output node, which Drop cannot run", () => {
    expect(embedProblem(pipeline(["files", "resize"]))?.code).toBe("no_output");
  });
});
