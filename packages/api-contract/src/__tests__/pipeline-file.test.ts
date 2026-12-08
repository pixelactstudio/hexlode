import { describe, expect, it } from "vite-plus/test";

import { PIPELINE_FILE_MAX_BYTES, PIPELINE_MAX_NODES } from "../constants";
import { PipelineFileSchema } from "../hub/pipeline-file";

function validFile() {
  return {
    format: "hexlode-pipeline",
    version: 2,
    name: "Shrink for the web",
    nodes: [
      { id: "input", type: "input", settings: {}, position: { x: 0, y: 0 } },
      { id: "resize", type: "resize", settings: { width: 1200 }, position: { x: 240, y: 0 } },
      { id: "custom", type: `custom:${"a".repeat(64)}`, settings: {}, position: { x: 480, y: 0 } },
    ],
    connections: [
      { id: "c1", source: "input", sourcePort: "image", target: "resize" },
      { id: "c2", source: "resize", sourcePort: "image", target: "custom" },
    ],
    tool: { title: "Shrink", pinned: [{ node: "resize", setting: "width", label: "Width" }] },
    requires: { customNodes: [{ id: "custom", sha256: "a".repeat(64) }] },
  };
}

function issuesOf(value: unknown) {
  const result = PipelineFileSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code }));
}

describe("PipelineFileSchema", () => {
  it("accepts a well-formed file and keeps every field", () => {
    const file = validFile();
    expect(PipelineFileSchema.parse(file)).toEqual(file);
  });

  it("accepts version 1 files without a Tool block", () => {
    const { tool: _tool, requires: _requires, ...file } = validFile();
    expect(PipelineFileSchema.safeParse({ ...file, version: 1 }).success).toBe(true);
  });

  it("rejects another format and unknown versions", () => {
    expect(issuesOf({ ...validFile(), format: "other" })).toContainEqual({ path: "format", code: "invalid_value" });
    expect(issuesOf({ ...validFile(), version: 3 })).toHaveLength(1);
  });

  it("rejects unknown keys at every level", () => {
    expect(issuesOf({ ...validFile(), extra: true })).toContainEqual({ path: "", code: "unrecognized_keys" });
    const file = validFile();
    const [first, ...rest] = file.nodes;
    expect(issuesOf({ ...file, nodes: [{ ...first, label: "x" }, ...rest] })).toContainEqual({
      path: "nodes.0",
      code: "unrecognized_keys",
    });
  });

  it("rejects node types that are neither kebab-case nor a custom node hash", () => {
    const file = validFile();
    for (const type of ["Resize", "resize_2", "custom:abc", `custom:${"A".repeat(64)}`, ""]) {
      const nodes = file.nodes.map((node, index) => (index === 1 ? { ...node, type } : node));
      expect(issuesOf({ ...file, nodes })).toContainEqual({ path: "nodes.1.type", code: "invalid_format" });
    }
  });

  it("rejects duplicate node ids", () => {
    const file = validFile();
    const nodes = [...file.nodes, { ...file.nodes[0]! }];
    expect(issuesOf({ ...file, nodes })).toContainEqual({ path: "nodes.3.id", code: "custom" });
  });

  it("rejects connections and pins that point at missing nodes", () => {
    const file = validFile();
    const connections = [{ id: "c3", source: "ghost", sourcePort: "image", target: "resize" }];
    expect(issuesOf({ ...file, connections })).toContainEqual({ path: "connections.0.source", code: "custom" });
    const tool = { title: "Shrink", pinned: [{ node: "ghost", setting: "width" }] };
    expect(issuesOf({ ...file, tool })).toContainEqual({ path: "tool.pinned.0.node", code: "custom" });
  });

  it("bounds the node count", () => {
    const nodes = Array.from({ length: PIPELINE_MAX_NODES + 1 }, (_, index) => ({
      id: `n${index}`,
      type: "resize",
      settings: {},
      position: { x: 0, y: 0 },
    }));
    expect(issuesOf({ ...validFile(), nodes, connections: [], tool: undefined })).toContainEqual({
      path: "nodes",
      code: "too_big",
    });
  });

  it("bounds the serialized size", () => {
    const file = validFile();
    const big = "x".repeat(PIPELINE_FILE_MAX_BYTES);
    const nodes = file.nodes.map((node, index) => (index === 1 ? { ...node, settings: { note: big } } : node));
    expect(issuesOf({ ...file, nodes })).toContainEqual({ path: "", code: "custom" });
  });
});
