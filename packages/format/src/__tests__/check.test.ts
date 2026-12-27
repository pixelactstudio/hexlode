import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES } from "../catalogue/index.ts";
import { checkPipelineFile } from "../check.ts";
import { exportPipelineFile, importPipelineFile, pipelineFileData } from "../pipeline-file.ts";
import type { Pipeline, PipelineTool } from "../types.ts";

import { chain, node, WEB_READY } from "./sample.ts";

const connect = (source: string, target: string, sourcePort = "out") => ({
  id: `${source}-${sourcePort}-${target}`,
  source,
  sourcePort,
  target,
});

const data = (pipeline: Pipeline, tool?: PipelineTool) =>
  pipelineFileData({ name: "Test", pipeline, ...(tool ? { tool } : {}) });

/** `error code path` of each problem. */
const found = (file: unknown) =>
  checkPipelineFile(file).problems.map(({ level, code, path }) => `${level} ${code} ${path}`.trim());

describe("checkPipelineFile", () => {
  it("finds nothing wrong with a sound pipeline, as text, as data and as a version 1 file", () => {
    const sound = { ok: true, problems: [] };
    expect(checkPipelineFile(exportPipelineFile({ name: "Web", pipeline: WEB_READY }))).toEqual(sound);
    expect(checkPipelineFile(data(WEB_READY))).toEqual(sound);
    expect(checkPipelineFile({ ...data(WEB_READY), version: 1 })).toEqual(sound);
  });

  it("finds nothing wrong with any node at its defaults", () => {
    for (const { type, ports, defaults } of BUILT_IN_NODES) {
      if (type === "files" || type === "output") continue;
      // Optimize PNG takes nothing else, and Compress to size takes everything but PNG.
      const format = type === "optimize-png" ? "png" : "jpeg";
      const nodes = [
        node("files", "files"),
        node("convert", "convert", { format }),
        node("step", type),
        node("output", "output"),
      ];
      const connections = [
        connect("files", "convert"),
        connect("convert", "step"),
        // A Filter's last output takes what its rules leave.
        connect("step", "output", ports(defaults).at(-1)?.id),
      ];
      expect(found(data({ nodes, connections })), type).toEqual([]);
    }
  });

  it("names a mistyped setting, which opening the file would ignore, and the ones there are", () => {
    const pipeline = chain(["resize", { mode: "width", widht: 400 }], ["output"]);
    expect(() => importPipelineFile(JSON.stringify(data(pipeline)))).not.toThrow();
    const check = checkPipelineFile(data(pipeline));
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual([
      expect.objectContaining({ code: "unknown_setting", path: "pipeline.nodes[1].settings.widht" }),
    ]);
    expect(check.problems[0]?.message).toContain('Resize has no setting "widht"');
    expect(check.problems[0]?.message).toContain("longestEdge, width, height");
  });

  it("looks inside settings that hold others", () => {
    const rule = { id: "big", field: "width", operator: "more", pixel: 900 };
    const pipeline: Pipeline = {
      nodes: [
        node("files", "files"),
        node("filter", "filter", { rules: [rule] }),
        node("convert", "convert", { webp: { qualty: 50 } }),
        node("output", "output"),
      ],
      connections: [connect("files", "filter"), connect("filter", "convert", "big"), connect("convert", "output")],
    };
    expect(found(data(pipeline))).toEqual([
      "error unknown_setting pipeline.nodes[1].settings.rules[0].pixel",
      "error unknown_setting pipeline.nodes[2].settings.webp.qualty",
    ]);
  });

  it("lists every setting that is out of range, with its place and why", () => {
    const pipeline = chain(["resize", { width: 0, percent: "half" }], ["convert", { format: "gif" }], ["output"]);
    expect(found(data(pipeline))).toEqual([
      "error invalid_settings pipeline.nodes[1].settings.width",
      "error invalid_settings pipeline.nodes[1].settings.percent",
      "error invalid_settings pipeline.nodes[2].settings.format",
    ]);
    expect(checkPipelineFile(data(pipeline)).problems[0]?.message).toMatch(
      /^The settings of Resize are not valid\. width: .+\.$/,
    );
  });

  it("lists problems of different kinds together", () => {
    const pipeline: Pipeline = {
      nodes: [node("files", "files"), node("files", "files"), node("glow", "glow"), node("output", "output")],
      connections: [connect("files", "output", "side"), connect("files", "nowhere")],
    };
    const tool = { title: "T", pinned: [{ node: "output", setting: "colour" }] };
    expect(found(data(pipeline, tool))).toEqual([
      "error unknown_nodes pipeline.nodes[2].type",
      "error several_files_nodes pipeline.nodes[1]",
      "error duplicate_node_ids pipeline.nodes[1].id",
      "error unknown_port pipeline.connections[0].sourcePort",
      "error missing_node pipeline.connections[1].target",
      "error invalid_pin tool.pinned[0].setting",
    ]);
  });

  it("says where a file's structure is wrong", () => {
    const file = JSON.parse(exportPipelineFile({ name: "Web", pipeline: WEB_READY }));
    delete file.pipeline.nodes[1].position;
    file.pipeline.connections[0].target = 4;
    expect(found(file)).toEqual([
      "error damaged pipeline.nodes[1].position",
      "error damaged pipeline.connections[0].target",
    ]);
  });

  it.each([
    ["text that is not JSON", '{ "format": "hexlode-pipeline", '],
    ["other JSON", { name: "package" }],
    ["nothing", undefined],
    ["data that JSON cannot hold", { format: "hexlode-pipeline", version: 2n }],
  ])("refuses %s without throwing", (_case, file) => {
    expect(found(file)).toEqual(["error not_pipeline_file"]);
  });

  it("asks for a Files node and an Output node", () => {
    expect(found(data({ nodes: [node("output", "output")], connections: [] }))).toEqual([
      "error no_files_node pipeline.nodes",
    ]);
    expect(found(data(chain(["resize"])))).toEqual(["error no_output_node pipeline.nodes"]);
  });

  it("says when no image can reach an Output node", () => {
    const pipeline = { nodes: [node("files", "files"), node("output", "output")], connections: [] };
    expect(found(data(pipeline))).toEqual([
      "error nothing_saved pipeline.connections",
      "warning not_connected pipeline.nodes[1]",
    ]);
  });

  it("names a connection nothing can travel, once, and what would fix it", () => {
    const pipeline = chain(["convert", { format: "jpeg" }], ["optimize-png"], ["output"]);
    const check = checkPipelineFile(data(pipeline));
    expect(found(data(pipeline))).toEqual([
      "error nothing_enters pipeline.connections[1]",
      "error nothing_saved pipeline.connections",
    ]);
    expect(check.problems[0]?.message).toContain("Add Convert to PNG before it.");
  });

  it("warns about steps that do nothing, and still passes", () => {
    const { nodes, connections } = WEB_READY;
    const check = checkPipelineFile(
      data({
        nodes: [...nodes, node("alone", "rotate"), node("lost", "crop")],
        connections: [...connections, connect("files", "lost")],
      }),
    );
    expect(check.ok).toBe(true);
    expect(check.problems.map(({ level, code }) => `${level} ${code}`)).toEqual([
      "warning not_connected",
      "warning not_saved",
    ]);
  });
});
