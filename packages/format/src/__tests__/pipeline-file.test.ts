import { describe, expect, it } from "vite-plus/test";

import { NODE_CATALOGUE } from "../catalogue/index.ts";
import { PIPELINE_FILE_VERSION } from "../constants.ts";
import {
  exportPipelineFile,
  importPipelineFile,
  MIGRATIONS,
  pipelineFileName,
  validatePipeline,
  validateTool,
} from "../pipeline-file.ts";
import type { NamedPipeline } from "../types.ts";

import { chain, node, WEB_READY } from "./sample.ts";

const file = (fields: Record<string, unknown>) =>
  JSON.stringify({
    format: "hexlode-pipeline",
    version: PIPELINE_FILE_VERSION,
    name: "x",
    pipeline: { nodes: [], connections: [] },
    ...fields,
  });

const refusal = (code: string, message?: string) =>
  expect.objectContaining({ name: "PipelineFileError", code, ...(message ? { message } : {}) });

describe("pipeline file", () => {
  it("round-trips a pipeline without changes", () => {
    const text = exportPipelineFile({ name: "My photos", pipeline: WEB_READY });
    const imported = importPipelineFile(text);
    expect(imported).toEqual({ name: "My photos", pipeline: WEB_READY });
    expect(exportPipelineFile(imported)).toBe(text);
  });

  it("writes versioned JSON", () => {
    const parsed = JSON.parse(exportPipelineFile({ name: "Empty", pipeline: { nodes: [], connections: [] } }));
    expect(parsed).toEqual({
      $schema: "https://hexlode.damnlabs.com/schema/pipeline.schema.json",
      format: "hexlode-pipeline",
      version: 2,
      name: "Empty",
      pipeline: { nodes: [], connections: [] },
    });
  });

  it("migrates older versions on import, one version at a time", () => {
    const old = JSON.stringify({
      format: "hexlode-pipeline",
      version: 0,
      title: "Old",
      graph: { nodes: [], connections: [] },
    });
    const migrations = {
      ...MIGRATIONS,
      0: (raw: Record<string, unknown>) => ({
        format: raw.format,
        version: 1,
        name: raw.title,
        pipeline: raw.graph,
      }),
    };
    expect(importPipelineFile(old, NODE_CATALOGUE, migrations)).toEqual({
      name: "Old",
      pipeline: { nodes: [], connections: [] },
    });
  });

  it("calls a file damaged when a migration does not move it forward", () => {
    const old = JSON.stringify({
      format: "hexlode-pipeline",
      version: 1,
      name: "x",
      pipeline: { nodes: [], connections: [] },
    });
    const stuck = { 1: (raw: Record<string, unknown>) => raw };
    expect(() => importPipelineFile(old, NODE_CATALOGUE, stuck)).toThrow(refusal("damaged"));
  });

  it("refuses a version it has no migration for", () => {
    expect(() => importPipelineFile(file({ version: 0 }))).toThrow(refusal("too_old"));
  });

  it.each([
    ["not json", "not_pipeline_file", "This is not a pipeline file."],
    [JSON.stringify({ format: "other", version: 1 }), "not_pipeline_file", "This is not a pipeline file."],
    [file({ version: "two" }), "not_pipeline_file", "This is not a pipeline file."],
    [file({ version: 99 }), "newer_version", "This file was made by a newer version of Hexlode."],
    [file({ name: "n".repeat(81) }), "damaged", "This pipeline file is damaged."],
    [
      file({ pipeline: { nodes: [node("a", "dither")], connections: [] } }),
      "unknown_nodes",
      "This pipeline uses nodes this version of Hexlode does not have: dither.",
    ],
    [
      file({ pipeline: { nodes: [node("a", "resize", { percent: -4, mode: "percent" })], connections: [] } }),
      "invalid_settings",
      "The settings of Resize are not valid.",
    ],
    [
      file({
        pipeline: {
          nodes: [node("a", "files")],
          connections: [{ id: "c", source: "a", sourcePort: "out", target: "missing" }],
        },
      }),
      "missing_node",
      "A connection points to a node that does not exist.",
    ],
  ])("refuses %s", (text, code, message) => {
    expect(() => importPipelineFile(text)).toThrow(refusal(code, message));
  });
});

describe("version 1 files", () => {
  it("open as version 2 with the same name and pipeline", () => {
    const v1 = JSON.stringify({ format: "hexlode-pipeline", version: 1, name: "Old photos", pipeline: WEB_READY });
    const opened = importPipelineFile(v1);
    expect(opened).toEqual({ name: "Old photos", pipeline: WEB_READY });
    expect(JSON.parse(exportPipelineFile(opened)).version).toBe(2);
  });

  it("migrate without gaining a tool", () => {
    expect(MIGRATIONS[1]?.({ format: "hexlode-pipeline", version: 1, name: "x" })).toEqual({
      format: "hexlode-pipeline",
      version: 2,
      name: "x",
    });
  });
});

describe("tool", () => {
  const tool = {
    title: "Web-ready photos",
    description: "Drop photos, get small WebP files.",
    pinned: [
      { node: "n0", setting: "longestEdge", label: "Longest edge" },
      { node: "n1", setting: "format" },
    ],
  };

  it("round-trips with the pipeline", () => {
    const named: NamedPipeline = { name: "Web", pipeline: WEB_READY, tool };
    const text = exportPipelineFile(named);
    expect(JSON.parse(text).tool).toEqual(tool);
    expect(importPipelineFile(text)).toEqual(named);
  });

  it("drops pins of nodes no longer in the pipeline when it is written", () => {
    const pipeline = chain(["resize"]);
    const written = JSON.parse(exportPipelineFile({ name: "x", pipeline, tool }));
    expect(written.tool.pinned).toEqual([{ node: "n0", setting: "longestEdge", label: "Longest edge" }]);
  });

  it.each([
    [
      "a node the pipeline does not have",
      [{ node: "ghost", setting: "width" }],
      "The tool pins a setting of a node the pipeline does not have.",
    ],
    [
      "a setting the node does not have",
      [{ node: "n0", setting: "colour" }],
      "The tool pins a setting Resize does not have.",
    ],
    [
      "the same setting twice",
      [
        { node: "n0", setting: "width" },
        { node: "n0", setting: "width", label: "Again" },
      ],
      "The tool pins the same setting twice.",
    ],
  ])("refuses a pin of %s", (_case, pinned, message) => {
    const text = file({ pipeline: WEB_READY, tool: { title: "T", pinned } });
    expect(() => importPipelineFile(text)).toThrow(refusal("invalid_pin", message));
  });

  it("refuses a pin of an inherited object key", () => {
    expect(() => validateTool(WEB_READY, { title: "T", pinned: [{ node: "n0", setting: "toString" }] })).toThrow(
      refusal("invalid_pin"),
    );
  });

  it.each([
    ["no title", { pinned: [] }],
    ["an empty title", { title: "", pinned: [] }],
    ["a title too long", { title: "t".repeat(81), pinned: [] }],
    ["a description too long", { title: "T", description: "d".repeat(501), pinned: [] }],
    ["too many pins", { title: "T", pinned: Array.from({ length: 25 }, (_, i) => ({ node: "n0", setting: `s${i}` })) }],
    ["a pin label too long", { title: "T", pinned: [{ node: "n0", setting: "width", label: "l".repeat(81) }] }],
  ])("calls a tool with %s damaged", (_case, bad) => {
    expect(() => importPipelineFile(file({ pipeline: WEB_READY, tool: bad }))).toThrow(refusal("damaged"));
  });
});

describe("keys the format does not know", () => {
  it("are ignored when a file is opened and left out when it is written", () => {
    const opened = importPipelineFile(file({ pipeline: WEB_READY, requires: { customNodes: [] } }));
    expect(opened).not.toHaveProperty("requires");
    expect(JSON.parse(exportPipelineFile(opened))).not.toHaveProperty("requires");
  });
});

describe("pipeline checks", () => {
  it.each([
    [
      "a connection from an output the node does not have",
      {
        nodes: [node("files", "files"), node("resize", "resize")],
        connections: [{ id: "c", source: "files", sourcePort: "rule-1", target: "resize" }],
      },
      "unknown_port",
      "A connection leaves Files from an output it does not have.",
    ],
    [
      "a second Files node",
      { nodes: [node("a", "files"), node("b", "files")], connections: [] },
      "several_files_nodes",
      "A pipeline can have only one Files node.",
    ],
    [
      "two nodes with one id",
      { nodes: [node("a", "files"), node("a", "resize")], connections: [] },
      "duplicate_node_ids",
      "Two nodes share the same id.",
    ],
    [
      "two connections with one id",
      {
        nodes: [node("files", "files"), node("a", "resize"), node("b", "resize")],
        connections: [
          { id: "c", source: "files", sourcePort: "out", target: "a" },
          { id: "c", source: "files", sourcePort: "out", target: "b" },
        ],
      },
      "duplicate_connection_ids",
      "Two connections share the same id.",
    ],
    [
      "a loop",
      {
        nodes: [node("a", "resize"), node("b", "rotate")],
        connections: [
          { id: "c1", source: "a", sourcePort: "out", target: "b" },
          { id: "c2", source: "b", sourcePort: "out", target: "a" },
        ],
      },
      "loop",
      "The pipeline contains a loop.",
    ],
  ])("refuses %s", (_case, pipeline, code, message) => {
    expect(() => validatePipeline(pipeline)).toThrow(refusal(code, message));
  });

  it("accepts a connection from a Filter rule output", () => {
    const rule = { id: "small", field: "width", operator: "less", pixels: 100 };
    const pipeline = {
      nodes: [node("files", "files"), node("filter", "filter", { rules: [rule] }), node("r", "resize")],
      connections: [
        { id: "c1", source: "files", sourcePort: "out", target: "filter" },
        { id: "c2", source: "filter", sourcePort: "small", target: "r" },
      ],
    };
    expect(() => validatePipeline(pipeline)).not.toThrow();
  });

  it("checks against the catalogue it is given", () => {
    const empty = { get: () => undefined, list: () => [] };
    expect(() => validatePipeline(WEB_READY, empty)).toThrow(refusal("unknown_nodes"));
  });

  it("refuses a file whose node settings are not valid", () => {
    const text = exportPipelineFile({ name: "Broken", pipeline: chain(["background", { colour: "red" }]) });
    expect(() => importPipelineFile(text)).toThrow(
      refusal("invalid_settings", "The settings of Background are not valid."),
    );
  });

  it("keeps a watermark logo and the other settings through export and import", () => {
    const logo = { name: "logo.png", data: "iVBORw0KGgoAAAANSUhEUg==", width: 64, height: 32 };
    const pipeline = chain(
      ["image-watermark", { logo, position: "top-left", opacity: 55 }],
      ["responsive-set", { widths: [320, 640], sizes: "50vw" }],
    );
    expect(importPipelineFile(exportPipelineFile({ name: "Branded", pipeline })).pipeline).toEqual(pipeline);
  });
});

describe("file names", () => {
  it.each([
    ["Web photos", "Web-photos.json"],
    ["  a/b\\c  ", "abc.json"],
    ["***", "pipeline.json"],
  ])("names %j %s", (name, expected) => {
    expect(pipelineFileName(name)).toBe(expected);
  });
});
