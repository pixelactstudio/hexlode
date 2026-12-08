import { describe, expect, it } from "vite-plus/test";
import type { z } from "zod";

import { MAX_PIPELINE_NODES, PIPELINE_FILE_VERSION } from "@hexlode/format";

import { PIPELINE_FILE_MAX_BYTES } from "../constants";
import { HubPipelineFileSchema, PipelineFileSchema } from "../hub/pipeline-file";

const SHA = "a".repeat(64);

/** A `.hexlode` file as the Studio writes it: the graph under `pipeline`, with a tool and a custom node. */
function validFile() {
  return {
    format: "hexlode-pipeline",
    version: 2,
    name: "Shrink for the web",
    pipeline: {
      nodes: [
        { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
        { id: "resize", type: "resize", settings: { width: 1200 }, position: { x: 240, y: 0 } },
        { id: "custom", type: `custom:${SHA}`, settings: {}, position: { x: 480, y: 0 } },
      ],
      connections: [
        { id: "c1", source: "files", sourcePort: "out", target: "resize" },
        { id: "c2", source: "resize", sourcePort: "out", target: "custom" },
      ],
    },
    tool: { title: "Shrink", pinned: [{ node: "resize", setting: "width", label: "Width" }] },
    requires: { customNodes: [{ id: "custom", sha256: SHA }] },
  };
}

function issuesOf(value: unknown, schema: z.ZodType = PipelineFileSchema) {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code }));
}

describe("PipelineFileSchema", () => {
  it("accepts the file the Studio writes and keeps its tool and requires blocks", () => {
    const file = validFile();
    expect(PipelineFileSchema.parse(file)).toEqual(file);
  });

  it("accepts version 1 files, which the API migrates", () => {
    const { tool: _tool, requires: _requires, ...file } = validFile();
    expect(PipelineFileSchema.safeParse({ ...file, version: 1 }).success).toBe(true);
  });

  it("refuses the old Hub shape with the nodes at the top level", () => {
    const { pipeline, ...rest } = validFile();
    const issues = issuesOf({ ...rest, nodes: pipeline.nodes, connections: pipeline.connections });
    expect(issues).toContainEqual({ path: "pipeline", code: "invalid_type" });
    expect(issues).toContainEqual({ path: "", code: "unrecognized_keys" });
  });

  it("rejects another format and versions newer than this one", () => {
    expect(issuesOf({ ...validFile(), format: "other" })).toContainEqual({ path: "format", code: "invalid_value" });
    expect(issuesOf({ ...validFile(), version: PIPELINE_FILE_VERSION + 1 })).toContainEqual({
      path: "version",
      code: "too_big",
    });
    expect(issuesOf({ ...validFile(), version: 0 })).toContainEqual({ path: "version", code: "too_small" });
  });

  it("rejects unknown top-level keys", () => {
    expect(issuesOf({ ...validFile(), extra: true })).toContainEqual({ path: "", code: "unrecognized_keys" });
  });

  it("checks the tool and requires blocks with the format's schemas", () => {
    const file = validFile();
    expect(issuesOf({ ...file, tool: { title: "", pinned: [] } })).toContainEqual({
      path: "tool.title",
      code: "too_small",
    });
    expect(issuesOf({ ...file, requires: { customNodes: [{ id: "custom", sha256: "nope" }] } })).toContainEqual({
      path: "requires.customNodes.0.sha256",
      code: "invalid_format",
    });
  });

  it("bounds the node count with the format's limit", () => {
    const nodes = Array.from({ length: MAX_PIPELINE_NODES + 1 }, (_, index) => ({
      id: `n${index}`,
      type: "resize",
      settings: {},
      position: { x: 0, y: 0 },
    }));
    const { tool: _tool, requires: _requires, ...file } = validFile();
    expect(issuesOf({ ...file, pipeline: { nodes, connections: [] } })).toContainEqual({
      path: "pipeline.nodes",
      code: "too_big",
    });
  });

  it("bounds the serialized size", () => {
    const file = validFile();
    const big = "x".repeat(PIPELINE_FILE_MAX_BYTES);
    const nodes = file.pipeline.nodes.map((node, index) => (index === 1 ? { ...node, settings: { note: big } } : node));
    expect(issuesOf({ ...file, pipeline: { ...file.pipeline, nodes } })).toContainEqual({ path: "", code: "custom" });
  });
});

describe("HubPipelineFileSchema", () => {
  it("returns only files of the current version", () => {
    expect(HubPipelineFileSchema.parse(validFile())).toEqual(validFile());
    expect(issuesOf({ ...validFile(), version: 1 }, HubPipelineFileSchema)).toContainEqual({
      path: "version",
      code: "invalid_value",
    });
  });
});
