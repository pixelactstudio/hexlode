/**
 * The pipeline file: versioned JSON. Every published version stays readable; import
 * migrates older versions one step at a time.
 */
import { NODE_CATALOGUE } from "./catalogue/index.ts";
import {
  PIPELINE_FILE_EXTENSION,
  PIPELINE_FILE_FORMAT,
  PIPELINE_FILE_VERSION,
  PIPELINE_SCHEMA_URL,
} from "./constants.ts";
import {
  DAMAGED_FILE,
  type FoundProblem,
  isRecord,
  NOT_A_PIPELINE_FILE,
  PipelineFileError,
  pipelineProblems,
  toolProblems,
} from "./problems.ts";
import type { NamedPipeline, NodeCatalogue, Pipeline, PipelineTool } from "./types.ts";
import { type PipelineFileContents, pipelineFileSchema } from "./validators.ts";

export type Migration = (file: Record<string, unknown>) => Record<string, unknown>;

/** Upgrades a file from the version it is keyed by to the next version. */
export const MIGRATIONS: Record<number, Migration> = {
  // Version 2 only adds optional fields, so a version 1 file is a version 2 file as it is.
  1: (file) => ({ ...file, version: 2 }),
};

/** The pipeline file as plain data, before it is written as text. */
export function pipelineFileData({ name, pipeline, tool }: NamedPipeline) {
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

/** The file as text. It names its JSON Schema, so an editor checks it as someone types. */
export function exportPipelineFile(named: NamedPipeline) {
  return `${JSON.stringify({ $schema: PIPELINE_SCHEMA_URL, ...pipelineFileData(named) }, null, 2)}\n`;
}

/** Throws the first problem, as the refusal it is. */
function refuse(problems: Iterable<FoundProblem>) {
  const [problem] = problems;
  if (problem) throw new PipelineFileError(problem.message, problem.code);
}

/** Checks a pipeline against a catalogue: node types, their settings and the connections. */
export function validatePipeline(pipeline: Pipeline, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  refuse(pipelineProblems(pipeline, catalogue));
}

/** Every pinned setting names a node of the pipeline and a setting that node has, once. */
export function validateTool(pipeline: Pipeline, tool: PipelineTool, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  refuse(toolProblems(pipeline, tool, catalogue));
}

/** Checks everything a file carries: the pipeline and its tool. */
export function validateNamedPipeline(named: NamedPipeline, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  validatePipeline(named.pipeline, catalogue);
  if (named.tool) validateTool(named.pipeline, named.tool, catalogue);
}

/** A parsed file, checked to be a pipeline file and brought to the current version. */
export function currentFile(raw: unknown, migrations: Record<number, Migration> = MIGRATIONS) {
  if (!isRecord(raw) || raw.format !== PIPELINE_FILE_FORMAT) {
    throw new PipelineFileError(NOT_A_PIPELINE_FILE, "not_pipeline_file");
  }
  let file = raw;
  let version = Number(file.version);
  if (!Number.isInteger(version)) {
    throw new PipelineFileError(NOT_A_PIPELINE_FILE, "not_pipeline_file");
  }
  if (version > PIPELINE_FILE_VERSION) {
    throw new PipelineFileError("This file was made by a newer version of Hexlode.", "newer_version");
  }
  while (version < PIPELINE_FILE_VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new PipelineFileError("This pipeline file is too old to open.", "too_old");
    file = migrate(file);
    const next = Number(file.version);
    if (!Number.isInteger(next) || next <= version) {
      throw new PipelineFileError(DAMAGED_FILE, "damaged");
    }
    version = next;
  }
  return file;
}

/** What a file of the current version carries, once its structure is known to be right. */
export function namedPipelineOf({ name, pipeline, tool }: PipelineFileContents): NamedPipeline {
  return { name, pipeline, ...(tool === undefined ? {} : { tool }) };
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
    throw new PipelineFileError(NOT_A_PIPELINE_FILE, "not_pipeline_file");
  }
  const parsed = pipelineFileSchema.safeParse(currentFile(raw, migrations));
  if (!parsed.success) throw new PipelineFileError(DAMAGED_FILE, "damaged");
  const named = namedPipelineOf(parsed.data);
  validateNamedPipeline(named, catalogue);
  return named;
}

export function pipelineFileName(name: string) {
  const safe = name
    .replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
    .trim()
    .replaceAll(/\s+/g, "-");
  return `${safe || "pipeline"}${PIPELINE_FILE_EXTENSION}`;
}
