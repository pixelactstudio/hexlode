import { describe, expect, it } from "vite-plus/test";

import { ComposedPipelineFileSchema } from "@hexlode/api-contract/compose/compose.responses";
import type { NamedPipeline } from "@hexlode/format";
import { importPipelineFile, NODE_CATALOGUE } from "@hexlode/format";

import type { ComposeAnswer, ComposeAnswerCheck } from "../compose-answer";
import { checkComposeAnswer } from "../compose-answer";
import { answerWithUnknownPort, validAnswer } from "./answers";

function check(answer: ComposeAnswer | string, current: NamedPipeline | null = null): ComposeAnswerCheck {
  return checkComposeAnswer(typeof answer === "string" ? answer : JSON.stringify(answer), current);
}

function errorsOf(result: ComposeAnswerCheck): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.errors;
}

function nodesOf(answer: ComposeAnswer, ...extra: ComposeAnswer["nodes"]) {
  return [...answer.nodes, ...extra];
}

describe("checkComposeAnswer", () => {
  it("turns a valid answer into a version 2 pipeline file the format's parser opens", () => {
    const result = check(validAnswer());
    if (!result.ok) throw new Error(`refused: ${result.errors.join(" ")}`);
    expect(ComposedPipelineFileSchema.parse(result.file)).toEqual(result.file);
    expect(result.file).toMatchObject({ format: "hexlode-pipeline", version: 2, name: "Web-ready WebP" });
    expect(result.summary).toBe(validAnswer().summary);

    const opened = importPipelineFile(JSON.stringify(result.file));
    expect(opened.pipeline.nodes.map((node) => node.type)).toEqual(["files", "resize", "convert", "output"]);
    expect(opened.pipeline.connections.map((connection) => [connection.source, connection.target])).toEqual([
      ["files", "resize"],
      ["resize", "convert"],
      ["convert", "output"],
    ]);
  });

  it("writes each node's whole settings, with the defaults the answer left out", () => {
    const result = check(validAnswer());
    if (!result.ok) throw new Error("refused");
    const resize = result.file.pipeline.nodes.find((node) => node.id === "resize");
    const resizeEntry = NODE_CATALOGUE.get("resize");
    expect(resize?.settings).toEqual({ ...resizeEntry?.defaults, longestEdge: 1600 });
  });

  it("lays new nodes out in columns by their depth from the Files node", () => {
    const result = check(validAnswer());
    if (!result.ok) throw new Error("refused");
    expect(result.file.pipeline.nodes.map((node) => node.position.x)).toEqual([0, 280, 560, 840]);
    expect(new Set(result.file.pipeline.nodes.map((node) => node.position.y))).toEqual(new Set([0]));
  });

  it("keeps the place of every node the current pipeline already had", () => {
    const current: NamedPipeline = {
      name: "Shrink",
      pipeline: {
        nodes: [
          { id: "files", type: "files", settings: {}, position: { x: -40, y: 300 } },
          { id: "resize", type: "resize", settings: { longestEdge: 800 }, position: { x: 500, y: 320 } },
        ],
        connections: [{ id: "c1", source: "files", sourcePort: "out", target: "resize" }],
      },
    };
    const result = check(validAnswer(), current);
    if (!result.ok) throw new Error("refused");
    const positions = Object.fromEntries(result.file.pipeline.nodes.map((node) => [node.id, node.position]));
    expect(positions.files).toEqual({ x: -40, y: 300 });
    expect(positions.resize).toEqual({ x: 500, y: 320 });
    expect(positions.convert).toEqual({ x: 560, y: 0 });
  });

  it("keeps a tool whose pins name settings the nodes have", () => {
    const tool = {
      title: "Shrink",
      description: null,
      pinned: [{ node: "resize", setting: "longestEdge", label: "Longest edge" }],
    };
    const result = check(validAnswer({ tool }));
    if (!result.ok) throw new Error("refused");
    expect(result.file.tool).toEqual({
      title: "Shrink",
      pinned: [{ node: "resize", setting: "longestEdge", label: "Longest edge" }],
    });
  });

  it("refuses a pin of a setting the node does not have", () => {
    const tool = {
      title: "Shrink",
      description: null,
      pinned: [{ node: "resize", setting: "colourfulness", label: null }],
    };
    expect(errorsOf(check(validAnswer({ tool })))).toEqual([expect.stringContaining("pins a setting")]);
  });

  it("refuses text that is not JSON", () => {
    expect(errorsOf(check("Here is your pipeline: files -> resize"))).toEqual([
      expect.stringContaining("not a JSON object"),
    ]);
  });

  it("refuses an answer missing fields of the format", () => {
    const { summary: _summary, ...withoutSummary } = validAnswer();
    expect(errorsOf(check(JSON.stringify(withoutSummary)))[0]).toContain("summary");
  });

  it("refuses node types that are not built in, custom nodes included", () => {
    for (const type of ["teleport", `custom:${"a".repeat(64)}`]) {
      const answer = validAnswer();
      const nodes = answer.nodes.map((node) => (node.id === "resize" ? { ...node, type } : node));
      expect(errorsOf(check({ ...answer, nodes }))).toEqual([expect.stringContaining(`"resize" has type "${type}"`)]);
    }
  });

  it("refuses settings that are not a JSON object or break the node's schema, naming the node", () => {
    for (const settings of ["longestEdge=1600", "[1600]", '{"longestEdge":0}', '{"mode":"sideways"}']) {
      const answer = validAnswer();
      const nodes = answer.nodes.map((node) => (node.id === "resize" ? { ...node, settings } : node));
      const errors = errorsOf(check({ ...answer, nodes }));
      expect(errors.length, settings).toBeGreaterThan(0);
      expect(errors[0], settings).toContain('Node "resize" (resize)');
    }
  });

  it("refuses a connection from a port the node does not have", () => {
    expect(errorsOf(check(answerWithUnknownPort()))).toEqual([expect.stringContaining("output it does not have")]);
  });

  it("refuses a connection whose items the target never accepts", () => {
    const answer = validAnswer({
      nodes: nodesOf(
        validAnswer(),
        { id: "pdf", type: "images-to-pdf", settings: "{}" },
        { id: "after", type: "resize", settings: "{}" },
      ),
    });
    const connections = [
      ...answer.connections,
      { source: "files", sourcePort: "out", target: "pdf" },
      { source: "pdf", sourcePort: "out", target: "after" },
    ];
    expect(errorsOf(check({ ...answer, connections }))).toEqual([
      expect.stringContaining('from "pdf" port "out" to "after" carries PDF documents, but Resize accepts only images'),
    ]);
  });

  it("refuses a pipeline without exactly one Files node", () => {
    const answer = validAnswer();
    const withoutFiles = {
      ...answer,
      nodes: answer.nodes.filter((node) => node.id !== "files"),
      connections: answer.connections.filter((connection) => connection.source !== "files"),
    };
    expect(errorsOf(check(withoutFiles))).toContainEqual(expect.stringContaining("exactly one Files node"));
    const twoFiles = { ...answer, nodes: nodesOf(answer, { id: "more-files", type: "files", settings: "{}" }) };
    expect(errorsOf(check(twoFiles))).toContainEqual(expect.stringContaining("this one has 2"));
  });

  it("refuses a node nothing connects into", () => {
    const answer = validAnswer({ nodes: nodesOf(validAnswer(), { id: "lonely", type: "rotate", settings: "{}" }) });
    expect(errorsOf(check(answer))).toEqual([expect.stringContaining('"lonely" has no connection into it')]);
  });

  it("refuses loops", () => {
    const answer = validAnswer();
    const connections = [...answer.connections, { source: "convert", sourcePort: "out", target: "resize" }];
    expect(errorsOf(check({ ...answer, connections }))).toEqual([expect.stringContaining("loop")]);
  });

  it("refuses the same connection twice", () => {
    const answer = validAnswer();
    const [first] = answer.connections;
    if (!first) throw new Error("fixture has no connections");
    expect(errorsOf(check({ ...answer, connections: [...answer.connections, first] }))).toEqual([
      expect.stringContaining("listed twice"),
    ]);
  });

  it("cuts a long name and summary to one bounded line", () => {
    const result = check(validAnswer({ name: `Web\n${"x".repeat(200)}`, summary: "y".repeat(900) }));
    if (!result.ok) throw new Error("refused");
    expect(result.file.name.length).toBeLessThanOrEqual(80);
    expect(result.file.name.startsWith("Web x")).toBe(true);
    expect(result.summary.length).toBeLessThanOrEqual(500);
  });

  it("bounds the reasons it sends back", () => {
    const answer = validAnswer();
    const nodes = Array.from({ length: 40 }, (_, index) => ({
      id: `n${index}`,
      type: "resize",
      settings: '{"width":-1}',
    }));
    const errors = errorsOf(check({ ...answer, nodes: [...answer.nodes, ...nodes] }));
    expect(errors).toHaveLength(12);
    for (const error of errors) expect(error.length).toBeLessThanOrEqual(240);
  });
});
