/**
 * The .hexlode pipeline file: versioned JSON. Every published version stays readable; import
 * migrates older versions one step at a time.
 */
import { isCustomNodeType, NODE_CATALOGUE } from "./catalogue/index.ts";
import { CUSTOM_NODE_TYPE_PREFIX, PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION } from "./constants.ts";
import { topologicalOrder } from "./graph.ts";
import type { NamedPipeline, NodeCatalogue, Pipeline, PipelineRequirements, PipelineTool } from "./types.ts";
import { pipelineFileSchema } from "./validators.ts";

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
  | "unlisted_custom_node"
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

export type Migration = (file: Record<string, unknown>) => Record<string, unknown>;

/** Upgrades a file from the version it is keyed by to the next version. */
export const MIGRATIONS: Record<number, Migration> = {
  // Version 2 only adds optional fields, so a version 1 file is a version 2 file as it is.
  1: (file) => ({ ...file, version: 2 }),
};

/** The pipeline file as plain data, before it is written as text. */
export function pipelineFileData({ name, pipeline, tool, requires }: NamedPipeline) {
  return {
    format: PIPELINE_FILE_FORMAT,
    version: PIPELINE_FILE_VERSION,
    name,
    pipeline: {
      nodes: pipeline.nodes.map(({ id, type, settings, position }) => ({ id, type, settings, position })),
      connections: pipeline.connections.map(({ id, source, sourcePort, target }) => ({
        id,
        source,
        sourcePort,
        target,
      })),
    },
    ...(tool === undefined ? {} : { tool: toolData(tool, pipeline) }),
    ...(requires === undefined
      ? {}
      : { requires: { customNodes: requires.customNodes.map(({ id, sha256 }) => ({ id, sha256 })) } }),
  };
}

/** The tool as written. A pin goes with its node, so pins of nodes no longer there are left out. */
function toolData({ title, description, pinned }: PipelineTool, pipeline: Pipeline): PipelineTool {
  const nodes = new Set(pipeline.nodes.map((node) => node.id));
  return {
    title,
    ...(description === undefined ? {} : { description }),
    pinned: pinned
      .filter((pin) => nodes.has(pin.node))
      .map(({ node, setting, label }) => ({ node, setting, ...(label === undefined ? {} : { label }) })),
  };
}

export function exportPipelineFile(named: NamedPipeline) {
  return `${JSON.stringify(pipelineFileData(named), null, 2)}\n`;
}

/** Checks a pipeline against a catalogue: node types, their settings and the connections. */
export function validatePipeline(pipeline: Pipeline, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  const missing = [...new Set(pipeline.nodes.map((node) => node.type))].filter((type) => !catalogue.get(type));
  if (missing.length > 0) {
    throw new PipelineFileError(
      `This pipeline uses nodes this version of Hexlode does not have: ${missing.join(", ")}.`,
      "unknown_nodes",
    );
  }
  /** The output ports of each node, from its settings. */
  const ports = new Map<string, Set<string>>();
  for (const node of pipeline.nodes) {
    const entry = catalogue.get(node.type);
    if (!entry) continue;
    try {
      const settings = entry.parseSettings(node.settings);
      ports.set(node.id, new Set(entry.ports(settings).map((port) => port.id)));
    } catch {
      throw new PipelineFileError(`The settings of ${entry.label} are not valid.`, "invalid_settings");
    }
  }
  if (pipeline.nodes.filter((node) => catalogue.get(node.type)?.hasInput === false).length > 1) {
    throw new PipelineFileError("A pipeline can have only one Files node.", "several_files_nodes");
  }
  const ids = new Set(pipeline.nodes.map((node) => node.id));
  if (ids.size !== pipeline.nodes.length) {
    throw new PipelineFileError("Two nodes share the same id.", "duplicate_node_ids");
  }
  if (new Set(pipeline.connections.map((c) => c.id)).size !== pipeline.connections.length) {
    throw new PipelineFileError("Two connections share the same id.", "duplicate_connection_ids");
  }
  for (const connection of pipeline.connections) {
    if (!ids.has(connection.source) || !ids.has(connection.target)) {
      throw new PipelineFileError("A connection points to a node that does not exist.", "missing_node");
    }
    if (!ports.get(connection.source)?.has(connection.sourcePort)) {
      const source = pipeline.nodes.find((node) => node.id === connection.source);
      const label = (source && catalogue.get(source.type)?.label) ?? "a node";
      throw new PipelineFileError(`A connection leaves ${label} from an output it does not have.`, "unknown_port");
    }
  }
  try {
    topologicalOrder(pipeline);
  } catch {
    throw new PipelineFileError("The pipeline contains a loop.", "loop");
  }
}

/** Every custom node the pipeline uses must be listed in `requires`, which names its module. */
export function validateRequirements(pipeline: Pipeline, requires: PipelineRequirements | undefined) {
  const listed = new Set(requires?.customNodes.map((node) => `${CUSTOM_NODE_TYPE_PREFIX}${node.sha256}`));
  for (const node of pipeline.nodes) {
    if (isCustomNodeType(node.type) && !listed.has(node.type)) {
      throw new PipelineFileError(
        "This pipeline uses a custom node it does not list, so it cannot say where to get it.",
        "unlisted_custom_node",
      );
    }
  }
}

/**
 * Every pinned setting names a node of the pipeline and a setting that node has, once. A built-in
 * node's settings are the keys of its defaults; a custom node's are the keys its settings hold.
 */
export function validateTool(pipeline: Pipeline, tool: PipelineTool, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  const nodes = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  for (const pin of tool.pinned) {
    const node = nodes.get(pin.node);
    if (!node) {
      throw new PipelineFileError("The tool pins a setting of a node the pipeline does not have.", "invalid_pin");
    }
    const keys = isCustomNodeType(node.type) ? node.settings : catalogue.get(node.type)?.defaults;
    if (!keys || !Object.hasOwn(keys, pin.setting)) {
      const label = catalogue.get(node.type)?.label ?? "a node";
      throw new PipelineFileError(`The tool pins a setting ${label} does not have.`, "invalid_pin");
    }
    const key = JSON.stringify([pin.node, pin.setting]);
    if (seen.has(key)) {
      throw new PipelineFileError("The tool pins the same setting twice.", "invalid_pin");
    }
    seen.add(key);
  }
}

/** Checks everything a file carries: the pipeline, the custom nodes it lists and its tool. */
export function validateNamedPipeline(named: NamedPipeline, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  validateRequirements(named.pipeline, named.requires);
  validatePipeline(named.pipeline, catalogue);
  if (named.tool) validateTool(named.pipeline, named.tool, catalogue);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function importPipelineFile(
  text: string,
  catalogue: NodeCatalogue = NODE_CATALOGUE,
  migrations: Record<number, Migration> = MIGRATIONS,
): NamedPipeline {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PipelineFileError("This is not a .hexlode file.", "not_pipeline_file");
  }
  if (!isRecord(raw) || raw.format !== PIPELINE_FILE_FORMAT) {
    throw new PipelineFileError("This is not a .hexlode file.", "not_pipeline_file");
  }
  let file: Record<string, unknown> = raw;
  let version = Number(file.version);
  if (!Number.isInteger(version)) {
    throw new PipelineFileError("This is not a .hexlode file.", "not_pipeline_file");
  }
  if (version > PIPELINE_FILE_VERSION) {
    throw new PipelineFileError("This file was made by a newer version of Hexlode.", "newer_version");
  }
  while (version < PIPELINE_FILE_VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new PipelineFileError("This .hexlode file is too old to open.", "too_old");
    file = migrate(file);
    const next = Number(file.version);
    if (!Number.isInteger(next) || next <= version) {
      throw new PipelineFileError("This .hexlode file is damaged.", "damaged");
    }
    version = next;
  }
  const parsed = pipelineFileSchema.safeParse(file);
  if (!parsed.success) throw new PipelineFileError("This .hexlode file is damaged.", "damaged");
  const { name, pipeline, tool, requires } = parsed.data;
  const named: NamedPipeline = {
    name,
    pipeline,
    ...(tool === undefined ? {} : { tool }),
    ...(requires === undefined ? {} : { requires }),
  };
  validateNamedPipeline(named, catalogue);
  return named;
}

export function pipelineFileName(name: string) {
  const safe = name
    .replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
    .trim()
    .replaceAll(/\s+/g, "-");
  return `${safe || "pipeline"}.hexlode`;
}
