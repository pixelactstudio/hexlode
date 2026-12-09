import { describe, expect, it } from "vite-plus/test";

import type { NamedPipeline } from "@hexlode/format";

import { embeddablePipeline, embedProblem } from "#/features/studio/embed-snippet";

const SHA = "d".repeat(64);

function pipeline(types: string[], requires?: NamedPipeline["requires"]): NamedPipeline {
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
  return { name: "Embed", pipeline: { nodes, connections }, ...(requires ? { requires } : {}) };
}

describe("what Drop can embed", () => {
  it("accepts a pipeline of built-in nodes from Files to Output", () => {
    expect(embedProblem(pipeline(["files", "resize", "output"]))).toBeNull();
  });

  it("refuses a pipeline with a custom node, which Drop does not run, saying why", () => {
    const problem = embedProblem(
      pipeline(["files", `custom:${SHA}`, "output"], { customNodes: [{ id: "glow@1.0.0", sha256: SHA }] }),
    );
    expect(problem?.code).toBe("custom_nodes");
    expect(problem?.message).toMatch(/custom node/i);
  });

  it("refuses a pipeline without an Output node, which Drop cannot run", () => {
    expect(embedProblem(pipeline(["files", "resize"]))?.code).toBe("no_output");
  });

  it("leaves out modules listed for custom nodes the pipeline no longer uses, which Drop would refuse", () => {
    const named = pipeline(["files", "output"], { customNodes: [{ id: "glow@1.0.0", sha256: SHA }] });
    expect(embedProblem(named)).toBeNull();
    expect(embeddablePipeline(named).requires).toBeUndefined();
    expect(embeddablePipeline(named).pipeline).toEqual(named.pipeline);
  });
});
