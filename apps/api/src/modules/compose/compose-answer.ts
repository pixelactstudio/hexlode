import { z } from "zod";

import {
  COMPOSE_PIPELINE_MAX_NODES,
  COMPOSE_SUMMARY_MAX_LENGTH,
} from "@hexlode/api-contract/compose/compose.constants";
import type { ComposedPipelineFile } from "@hexlode/api-contract/compose/compose.responses";
import { ComposedPipelineFileSchema } from "@hexlode/api-contract/compose/compose.responses";
import type {
  AnyNodeCatalogueEntry,
  Connection,
  ItemTypeSet,
  NamedPipeline,
  Pipeline,
  PipelineNode,
  PipelineTool,
} from "@hexlode/format";
import {
  BUILT_IN_NODES,
  describeTypes,
  importPipelineFile,
  intersect,
  MAX_NODE_ID_LENGTH,
  MAX_PIN_LABEL_LENGTH,
  MAX_PINNED_SETTINGS,
  MAX_PIPELINE_NAME_LENGTH,
  MAX_SETTING_KEY_LENGTH,
  MAX_TOOL_DESCRIPTION_LENGTH,
  MAX_TOOL_TITLE_LENGTH,
  PipelineFileError,
  pipelineFileData,
  topologicalOrder,
  union,
} from "@hexlode/format";

import {
  COMPOSE_FEEDBACK_ERROR_MAX_LENGTH,
  COMPOSE_LAYOUT_COLUMN_WIDTH,
  COMPOSE_LAYOUT_ROW_HEIGHT,
  COMPOSE_MAX_FEEDBACK_ERRORS,
  COMPOSE_SETTINGS_MAX_LENGTH,
} from "../../constants";

/*
 * Checks a model's answer and turns it into a pipeline file. Everything the model wrote is data to
 * be checked: the node types against the built-in catalogue, each node's settings against its
 * schema, every connection's port and item types, and finally the whole file with the format's own
 * parser. A refused answer comes back with reasons the model can act on.
 */

const FILES_NODE_TYPE = "files";
const DEFAULT_PIPELINE_NAME = "Composed pipeline";
const EMPTY: ItemTypeSet = new Set();

const BUILT_IN_BY_TYPE: ReadonlyMap<string, AnyNodeCatalogueEntry> = new Map(
  BUILT_IN_NODES.map((entry) => [entry.type, entry]),
);

const nodeIdSchema = z.string().trim().min(1).max(MAX_NODE_ID_LENGTH);

/** The answer as the structured output format describes it, with every size bounded. */
const ComposeAnswerSchema = z.object({
  name: z.string(),
  summary: z.string(),
  nodes: z
    .array(
      z.object({
        id: nodeIdSchema,
        type: z.string(),
        settings: z.string().max(COMPOSE_SETTINGS_MAX_LENGTH),
      }),
    )
    .min(1)
    .max(COMPOSE_PIPELINE_MAX_NODES),
  connections: z
    .array(
      z.object({ source: nodeIdSchema, sourcePort: z.string().min(1).max(MAX_NODE_ID_LENGTH), target: nodeIdSchema }),
    )
    .max(COMPOSE_PIPELINE_MAX_NODES * 4),
  tool: z
    .object({
      title: z.string().trim().min(1).max(MAX_TOOL_TITLE_LENGTH),
      description: z.string().trim().max(MAX_TOOL_DESCRIPTION_LENGTH).nullable(),
      pinned: z
        .array(
          z.object({
            node: nodeIdSchema,
            setting: z.string().min(1).max(MAX_SETTING_KEY_LENGTH),
            label: z.string().trim().min(1).max(MAX_PIN_LABEL_LENGTH).nullable(),
          }),
        )
        .max(MAX_PINNED_SETTINGS),
    })
    .nullable(),
});

export type ComposeAnswer = z.infer<typeof ComposeAnswerSchema>;

export type ComposeAnswerCheck =
  | { ok: true; file: ComposedPipelineFile; summary: string }
  | { ok: false; errors: string[] };

function refused(errors: string[]): ComposeAnswerCheck {
  return {
    ok: false,
    errors: errors
      .slice(0, COMPOSE_MAX_FEEDBACK_ERRORS)
      .map((error) =>
        error.length > COMPOSE_FEEDBACK_ERROR_MAX_LENGTH
          ? `${error.slice(0, COMPOSE_FEEDBACK_ERROR_MAX_LENGTH - 1)}…`
          : error,
      ),
  };
}

function pathText(path: readonly PropertyKey[]) {
  return path.length === 0 ? "the answer" : path.map(String).join(".");
}

function zodErrors(prefix: string, error: z.ZodError) {
  return error.issues.map((issue) => `${prefix}${pathText(issue.path)}: ${issue.message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One line of text cut to a length, for names and summaries the model writes too long. */
function singleLine(text: string, maxLength: number) {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > maxLength ? `${line.slice(0, maxLength - 1).trimEnd()}…` : line;
}

type ParsedNodes = { ok: true; nodes: PipelineNode[] } | { ok: false; errors: string[] };

/** Each node's type must be built in, and its settings must parse with the node's own schema. */
function parseNodes(answer: ComposeAnswer): ParsedNodes {
  const errors: string[] = [];
  const nodes: PipelineNode[] = [];
  for (const node of answer.nodes) {
    const entry = BUILT_IN_BY_TYPE.get(node.type);
    if (!entry) {
      errors.push(`Node "${node.id}" has type "${node.type}", which is not a built-in node type.`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(node.settings);
    } catch {
      errors.push(`Node "${node.id}" (${node.type}): settings is not a JSON object.`);
      continue;
    }
    if (!isRecord(raw)) {
      errors.push(`Node "${node.id}" (${node.type}): settings is not a JSON object.`);
      continue;
    }
    const settings = entry.schema.safeParse(raw);
    if (!settings.success) {
      errors.push(...zodErrors(`Node "${node.id}" (${node.type}) setting `, settings.error));
      continue;
    }
    nodes.push({ id: node.id, type: node.type, settings: settings.data, position: { x: 0, y: 0 } });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, nodes };
}

function connectionsOf(answer: ComposeAnswer): { connections: Connection[]; errors: string[] } {
  const seen = new Set<string>();
  const errors: string[] = [];
  const connections = answer.connections.map((connection, index) => {
    const key = JSON.stringify([connection.source, connection.sourcePort, connection.target]);
    if (seen.has(key)) {
      errors.push(
        `The connection from "${connection.source}" port "${connection.sourcePort}" to "${connection.target}" is listed twice.`,
      );
    }
    seen.add(key);
    return { id: `c${index + 1}`, ...connection };
  });
  return { connections, errors };
}

/** The Files node starts the pipeline, alone, and every other node has something entering it. */
function shapeErrors(pipeline: Pipeline): string[] {
  const errors: string[] = [];
  const filesNodes = pipeline.nodes.filter((node) => node.type === FILES_NODE_TYPE);
  if (filesNodes.length !== 1) {
    errors.push(`A pipeline has exactly one Files node; this one has ${filesNodes.length}.`);
  }
  const targets = new Set(pipeline.connections.map((connection) => connection.target));
  for (const node of pipeline.nodes) {
    if (node.type !== FILES_NODE_TYPE && !targets.has(node.id)) {
      errors.push(`Node "${node.id}" has no connection into it, so nothing would reach it.`);
    }
  }
  return errors;
}

/**
 * Follows item types from the Files node along every connection, as the engines do, and refuses a
 * connection that carries nothing its target accepts. Runs on a pipeline the format has checked.
 */
function refusedConnections(pipeline: Pipeline): string[] {
  const nodes = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const outputs = new Map<string, ItemTypeSet>();
  const errors: string[] = [];
  for (const id of topologicalOrder(pipeline)) {
    const node = nodes.get(id);
    const entry = node ? BUILT_IN_BY_TYPE.get(node.type) : undefined;
    if (!node || !entry) continue;
    const settings = entry.parseSettings(node.settings);
    const incoming = pipeline.connections.filter((connection) => connection.target === id);
    if (!entry.hasInput && incoming.length > 0) {
      errors.push(`${entry.label} "${id}" starts the pipeline, so nothing may connect into it.`);
    }
    const accepts = entry.hasInput ? entry.accepts(settings) : EMPTY;
    for (const connection of incoming) {
      const sent = outputs.get(`${connection.source}/${connection.sourcePort}`) ?? EMPTY;
      if (entry.hasInput && intersect(sent, accepts).size === 0) {
        const carries = sent.size === 0 ? "nothing" : describeTypes(sent);
        errors.push(
          `The connection from "${connection.source}" port "${connection.sourcePort}" to "${id}" carries ${carries}, but ${entry.label} accepts only ${describeTypes(accepts)}.`,
        );
      }
    }
    const input = union(
      incoming.map((connection) => outputs.get(`${connection.source}/${connection.sourcePort}`) ?? EMPTY),
    );
    const entering = entry.hasInput ? intersect(input, accepts) : EMPTY;
    for (const port of entry.ports(settings)) {
      outputs.set(`${id}/${port.id}`, entry.produces(settings, entering, port.id));
    }
  }
  return errors;
}

/**
 * Where each node goes on the canvas. A node the current pipeline already had keeps its place; a
 * new one goes in the column of its depth from the Files node, below the nodes already there.
 */
function placeNodes(pipeline: Pipeline, current: NamedPipeline | null): PipelineNode[] {
  const kept = new Map(current?.pipeline.nodes.map((node) => [node.id, node.position]));
  const depth = new Map<string, number>();
  for (const id of topologicalOrder(pipeline)) {
    const sources = pipeline.connections.filter((connection) => connection.target === id);
    depth.set(id, Math.max(0, ...sources.map((connection) => (depth.get(connection.source) ?? 0) + 1)));
  }
  const rows = new Map<number, number>();
  return pipeline.nodes.map((node) => {
    const position = kept.get(node.id);
    if (position) return { ...node, position: { ...position } };
    const column = depth.get(node.id) ?? 0;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    return { ...node, position: { x: column * COMPOSE_LAYOUT_COLUMN_WIDTH, y: row * COMPOSE_LAYOUT_ROW_HEIGHT } };
  });
}

function toolOf(answer: ComposeAnswer): PipelineTool | undefined {
  if (!answer.tool) return undefined;
  const { title, description, pinned } = answer.tool;
  return {
    title,
    ...(description ? { description } : {}),
    pinned: pinned.map(({ node, setting, label }) => ({ node, setting, ...(label ? { label } : {}) })),
  };
}

/**
 * Checks the text of a model's answer. A valid answer becomes a pipeline file of the current
 * version that the format's parser opens as it is; an invalid one becomes the reasons to send back.
 */
export function checkComposeAnswer(text: string, current: NamedPipeline | null): ComposeAnswerCheck {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return refused(["The answer is not a JSON object in the response format."]);
  }
  const parsed = ComposeAnswerSchema.safeParse(json);
  if (!parsed.success) return refused(zodErrors("", parsed.error));
  const answer = parsed.data;

  const nodes = parseNodes(answer);
  if (!nodes.ok) return refused(nodes.errors);
  const { connections, errors: connectionErrors } = connectionsOf(answer);
  const pipeline: Pipeline = { nodes: nodes.nodes, connections };
  const tool = toolOf(answer);
  const name = singleLine(answer.name, MAX_PIPELINE_NAME_LENGTH) || current?.name || DEFAULT_PIPELINE_NAME;
  const errors = [...connectionErrors, ...shapeErrors(pipeline)];
  if (errors.length > 0) return refused(errors);

  let opened: NamedPipeline;
  try {
    const named: NamedPipeline = { name, pipeline, ...(tool ? { tool } : {}) };
    opened = importPipelineFile(JSON.stringify(pipelineFileData(named)));
  } catch (error) {
    if (error instanceof PipelineFileError) return refused([error.message]);
    throw error;
  }
  const refusedTypes = refusedConnections(opened.pipeline);
  if (refusedTypes.length > 0) return refused(refusedTypes);

  const placed: NamedPipeline = {
    ...opened,
    pipeline: { ...opened.pipeline, nodes: placeNodes(opened.pipeline, current) },
  };
  const file = ComposedPipelineFileSchema.safeParse(pipelineFileData(placed));
  if (!file.success) return refused(zodErrors("The pipeline file ", file.error));
  const summary = singleLine(answer.summary, COMPOSE_SUMMARY_MAX_LENGTH);
  if (summary.length === 0) return refused(["The summary is empty."]);
  return { ok: true, file: file.data, summary };
}
