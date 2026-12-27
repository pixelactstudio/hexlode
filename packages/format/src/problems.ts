/**
 * What is wrong with a pipeline: one finder for the node graph and one for the tool. Opening a file
 * stops at the first problem; checking one, in `check.ts`, lists them all.
 */
import { z } from "zod";

import { topologicalOrder } from "./graph.ts";
import type { NodeCatalogue, Pipeline, PipelineTool } from "./types.ts";

/** Why a pipeline file or link was refused, for code that reacts to a kind of refusal. */
export type PipelineFileErrorCode =
  | "not_pipeline_file"
  | "newer_version"
  | "too_old"
  | "damaged"
  | "unknown_nodes"
  | "invalid_settings"
  | "duplicate_node_ids"
  | "duplicate_connection_ids"
  | "several_files_nodes"
  | "missing_node"
  | "unknown_port"
  | "loop"
  | "invalid_pin"
  | "link_empty"
  | "link_damaged"
  | "link_newer_version";

export class PipelineFileError extends Error {
  /** The message is for people; the code is for code. */
  readonly code: PipelineFileErrorCode;

  constructor(message: string, code: PipelineFileErrorCode) {
    super(message);
    this.name = "PipelineFileError";
    this.code = code;
  }
}

export const NOT_A_PIPELINE_FILE = "This is not a pipeline file.";
export const DAMAGED_FILE = "This pipeline file is damaged.";

/** A reason to refuse a pipeline, and where in its file it is. */
export interface FoundProblem {
  code: PipelineFileErrorCode;
  message: string;
  /** Such as `pipeline.nodes[1].settings.width`. */
  path: string;
  /** What only someone who edits the file needs to know. */
  detail?: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A place in a file as JavaScript writes it: `pipeline.nodes[1].settings`. */
export function pathText(keys: readonly PropertyKey[]) {
  return keys
    .map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
    .join("")
    .replace(/^\./, "");
}

const nodePath = (index: number, ...keys: PropertyKey[]) => pathText(["pipeline", "nodes", index, ...keys]);
const connectionPath = (index: number, key: string) => pathText(["pipeline", "connections", index, key]);

/** The places of ids that an earlier entry already has. */
function repeats(entries: readonly { id: string }[]) {
  const seen = new Set<string>();
  return [...entries.entries()].flatMap(([index, { id }]) => {
    if (seen.has(id)) return [{ index, id }];
    seen.add(id);
    return [];
  });
}

/** Why settings were refused, as zod reports it, or once without a place for any other reason. */
function settingIssues(reason: unknown): { path: readonly PropertyKey[]; detail?: string }[] {
  if (!(reason instanceof z.ZodError)) return [{ path: [] }];
  return reason.issues.map(({ path, message }) => ({
    path,
    detail: path.length > 0 ? `${pathText(path)}: ${message}.` : `${message}.`,
  }));
}

/** Every reason to refuse a pipeline's nodes and connections, the one a refusal names first. */
export function* pipelineProblems(pipeline: Pipeline, catalogue: NodeCatalogue): Generator<FoundProblem> {
  const { nodes, connections } = pipeline;
  const unknown = [...nodes.entries()].filter(([, node]) => !catalogue.get(node.type));
  const [firstUnknown] = unknown;
  if (firstUnknown) {
    const types = [...new Set(unknown.map(([, node]) => node.type))];
    yield {
      code: "unknown_nodes",
      message: `This pipeline uses nodes this version of Hexlode does not have: ${types.join(", ")}.`,
      path: nodePath(firstUnknown[0], "type"),
      detail: "Check the spelling, or update Hexlode.",
    };
  }

  /** The output ports of each node whose settings are right. */
  const ports = new Map<string, Set<string>>();
  for (const [index, node] of nodes.entries()) {
    const entry = catalogue.get(node.type);
    if (!entry) continue;
    try {
      const settings = entry.parseSettings(node.settings);
      ports.set(node.id, new Set(entry.ports(settings).map((port) => port.id)));
    } catch (reason) {
      for (const { path, detail } of settingIssues(reason)) {
        yield {
          code: "invalid_settings",
          message: `The settings of ${entry.label} are not valid.`,
          path: nodePath(index, "settings", ...path),
          ...(detail ? { detail } : {}),
        };
      }
    }
  }

  const starts = [...nodes.entries()].filter(([, node]) => catalogue.get(node.type)?.hasInput === false);
  for (const [index] of starts.slice(1)) {
    yield {
      code: "several_files_nodes",
      message: "A pipeline can have only one Files node.",
      path: nodePath(index),
    };
  }
  const sameNodes = repeats(nodes);
  for (const { index, id } of sameNodes) {
    yield {
      code: "duplicate_node_ids",
      message: "Two nodes share the same id.",
      path: nodePath(index, "id"),
      detail: `It is ${JSON.stringify(id)}.`,
    };
  }
  for (const { index, id } of repeats(connections)) {
    yield {
      code: "duplicate_connection_ids",
      message: "Two connections share the same id.",
      path: connectionPath(index, "id"),
      detail: `It is ${JSON.stringify(id)}.`,
    };
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  let joined = true;
  for (const [index, connection] of connections.entries()) {
    const source = byId.get(connection.source);
    const missing = source ? (byId.has(connection.target) ? undefined : "target") : "source";
    if (missing) {
      joined = false;
      yield {
        code: "missing_node",
        message: "A connection points to a node that does not exist.",
        path: connectionPath(index, missing),
        detail: `No node has the id ${JSON.stringify(connection[missing])}.`,
      };
      continue;
    }
    const outputs = ports.get(connection.source);
    if (outputs && !outputs.has(connection.sourcePort)) {
      yield {
        code: "unknown_port",
        message: `A connection leaves ${(source && catalogue.get(source.type)?.label) ?? "a node"} from an output it does not have.`,
        path: connectionPath(index, "sourcePort"),
        detail: `It is ${JSON.stringify(connection.sourcePort)}; the node has ${[...outputs].join(", ")}.`,
      };
    }
  }

  // The order only means something once every connection joins two nodes that can be told apart.
  if (!joined || sameNodes.length > 0) return;
  try {
    topologicalOrder(pipeline);
  } catch {
    yield { code: "loop", message: "The pipeline contains a loop.", path: "pipeline.connections" };
  }
}

/** Every reason to refuse a tool's pinned settings. */
export function* toolProblems(
  pipeline: Pipeline,
  tool: PipelineTool,
  catalogue: NodeCatalogue,
): Generator<FoundProblem> {
  const nodes = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  for (const [index, pin] of tool.pinned.entries()) {
    const problem = (key: string, message: string): FoundProblem => ({
      code: "invalid_pin",
      message,
      path: pathText(["tool", "pinned", index, key]),
    });
    const node = nodes.get(pin.node);
    if (!node) {
      yield problem("node", "The tool pins a setting of a node the pipeline does not have.");
      continue;
    }
    const entry = catalogue.get(node.type);
    if (!entry || !Object.hasOwn(entry.defaults, pin.setting)) {
      yield problem("setting", `The tool pins a setting ${entry?.label ?? "a node"} does not have.`);
      continue;
    }
    const key = JSON.stringify([pin.node, pin.setting]);
    if (seen.has(key)) yield problem("setting", "The tool pins the same setting twice.");
    seen.add(key);
  }
}
