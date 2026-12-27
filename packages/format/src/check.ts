/**
 * Checks a pipeline file before it ships. Opening a file stops at the first reason to refuse it;
 * this lists every one with its place, and what opening lets through: settings that would be
 * ignored and steps that do nothing.
 */
import { analysePipeline } from "./analysis.ts";
import { NODE_CATALOGUE } from "./catalogue/index.ts";
import { currentFile, namedPipelineOf } from "./pipeline-file.ts";
import {
  DAMAGED_FILE,
  isRecord,
  NOT_A_PIPELINE_FILE,
  pathText,
  PipelineFileError,
  type PipelineFileErrorCode,
  pipelineProblems,
  toolProblems,
} from "./problems.ts";
import type { NodeCatalogue, Pipeline } from "./types.ts";
import { pipelineFileSchema } from "./validators.ts";

export type PipelineProblemCode =
  | PipelineFileErrorCode
  | "unknown_setting"
  | "no_files_node"
  | "no_output_node"
  | "nothing_enters"
  | "nothing_saved"
  | "not_connected"
  | "not_saved";

export interface PipelineProblem {
  /** An `error` stops the pipeline or makes it do something else than its file says. A `warning` is a part that does nothing. */
  level: "error" | "warning";
  code: PipelineProblemCode;
  /** What is wrong and how to put it right, for the person who edits the file. */
  message: string;
  /** Where in the file, such as `pipeline.nodes[1].settings.width`. Empty for the file as a whole. */
  path: string;
}

export interface PipelineCheck {
  /** No problem is an error. */
  ok: boolean;
  problems: PipelineProblem[];
}

const error = (code: PipelineProblemCode, path: string, message: string): PipelineProblem => ({
  level: "error",
  code,
  message,
  path,
});
const warning = (code: PipelineProblemCode, path: string, message: string): PipelineProblem => ({
  level: "warning",
  code,
  message,
  path,
});

/** The file as data. Data is read back from its text, so it is judged as the file it would make. */
function parse(file: unknown): { raw: unknown } | { reason: string } {
  try {
    return { raw: JSON.parse(typeof file === "string" ? file : JSON.stringify(file)) };
  } catch (reason) {
    return { reason: reason instanceof Error ? reason.message : "It is not JSON" };
  }
}

/** Settings a node was given and does not have. Opening the file drops them without a word. */
function* ignoredKeys(
  given: unknown,
  used: unknown,
  path: PropertyKey[],
): Generator<{ path: PropertyKey[]; known: string[] }> {
  if (Array.isArray(given) && Array.isArray(used)) {
    for (const [index, value] of given.entries()) yield* ignoredKeys(value, used[index], [...path, index]);
  } else if (isRecord(given) && isRecord(used)) {
    for (const [key, value] of Object.entries(given)) {
      if (Object.hasOwn(used, key)) yield* ignoredKeys(value, used[key], [...path, key]);
      else yield { path: [...path, key], known: Object.keys(used) };
    }
  }
}

function* settingProblems(pipeline: Pipeline, catalogue: NodeCatalogue): Generator<PipelineProblem> {
  for (const [index, node] of pipeline.nodes.entries()) {
    const entry = catalogue.get(node.type);
    if (!entry) continue;
    for (const { path, known } of ignoredKeys(node.settings, entry.parseSettings(node.settings), [])) {
      const settings = known.length > 0 ? `Its settings here are ${known.join(", ")}.` : "It has no settings.";
      yield error(
        "unknown_setting",
        pathText(["pipeline", "nodes", index, "settings", ...path]),
        `${entry.label} has no setting ${JSON.stringify(String(path.at(-1)))}, so it would be ignored. ${settings}`,
      );
    }
  }
}

/** Ids of the nodes whose items can still reach an Output node, those nodes included. */
function leadsToOutput(pipeline: Pipeline, outputs: ReadonlySet<string>) {
  const found = new Set(outputs);
  const pending = [...outputs];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    for (const { source, target } of pipeline.connections) {
      if (target !== id || found.has(source)) continue;
      found.add(source);
      pending.push(source);
    }
  }
  return found;
}

/** What a sound pipeline still gets wrong: steps no image reaches, and work that is never saved. */
function* flowProblems(pipeline: Pipeline, catalogue: NodeCatalogue): Generator<PipelineProblem> {
  const { nodes, connections } = pipeline;
  if (!nodes.some((node) => catalogue.get(node.type)?.hasInput === false)) {
    yield error("no_files_node", "pipeline.nodes", "The pipeline needs a Files node, where images enter it.");
    return;
  }
  const outputs = new Set(nodes.filter((node) => catalogue.get(node.type)?.delivers).map((node) => node.id));
  if (outputs.size === 0) {
    yield error("no_output_node", "pipeline.nodes", "The pipeline needs an Output node, which saves what reaches it.");
    return;
  }

  const { connections: checks, outputs: leaving, order } = analysePipeline(pipeline, catalogue);
  /** Nodes an image can get to. */
  const entered = new Set(nodes.filter((node) => !catalogue.get(node.type)?.hasInput).map((node) => node.id));
  for (const id of order) {
    for (const [index, connection] of connections.entries()) {
      const check = checks.get(connection.id);
      // Behind a step nothing enters, only that step is at fault.
      if (connection.target !== id || !check || !entered.has(connection.source)) continue;
      if (check.status !== "refused") {
        entered.add(id);
        continue;
      }
      const empty = !leaving.get(`${connection.source}/${connection.sourcePort}`)?.size;
      const path = pathText(["pipeline", "connections", index]);
      yield error("nothing_enters", path, empty ? "No image ever leaves by this output." : check.message);
    }
  }
  if (![...outputs].some((id) => entered.has(id))) {
    yield error(
      "nothing_saved",
      "pipeline.connections",
      "No image can reach an Output node, so nothing would be saved.",
    );
  }

  const saved = leadsToOutput(pipeline, outputs);
  const targets = new Set(connections.map((connection) => connection.target));
  for (const [index, node] of nodes.entries()) {
    const entry = catalogue.get(node.type);
    const path = pathText(["pipeline", "nodes", index]);
    if (entry?.hasInput && !targets.has(node.id)) {
      yield warning("not_connected", path, `Nothing is connected to ${entry.label}, so it does nothing.`);
    } else if (entry?.hasInput && !saved.has(node.id)) {
      yield warning(
        "not_saved",
        path,
        `${entry.label} does not lead to an Output node, so what it makes is not saved.`,
      );
    }
  }
}

function* fileProblems(file: unknown, catalogue: NodeCatalogue): Generator<PipelineProblem> {
  const parsed = parse(file);
  if ("reason" in parsed) {
    yield error("not_pipeline_file", "", `${NOT_A_PIPELINE_FILE} ${parsed.reason}.`);
    return;
  }
  let current: Record<string, unknown>;
  try {
    current = currentFile(parsed.raw);
  } catch (reason) {
    if (!(reason instanceof PipelineFileError)) throw reason;
    yield error(reason.code, "", reason.message);
    return;
  }
  const contents = pipelineFileSchema.safeParse(current);
  if (!contents.success) {
    for (const { path, message } of contents.error.issues) {
      yield error("damaged", pathText(path), `${DAMAGED_FILE} ${message}.`);
    }
    return;
  }

  const { pipeline, tool } = namedPipelineOf(contents.data);
  const refusals = [...pipelineProblems(pipeline, catalogue), ...(tool ? toolProblems(pipeline, tool, catalogue) : [])];
  for (const { code, path, message, detail } of refusals) {
    yield error(code, path, detail ? `${message} ${detail}` : message);
  }
  // The checks below read every node's settings and follow every connection, so those must be sound.
  if (refusals.length > 0) return;
  yield* settingProblems(pipeline, catalogue);
  yield* flowProblems(pipeline, catalogue);
}

/** Checks a pipeline file, given as its text or as the data in it, and lists all that is wrong. Never throws. */
export function checkPipelineFile(file: unknown, catalogue: NodeCatalogue = NODE_CATALOGUE): PipelineCheck {
  const problems = [...fileProblems(file, catalogue)];
  return { ok: problems.every(({ level }) => level !== "error"), problems };
}
