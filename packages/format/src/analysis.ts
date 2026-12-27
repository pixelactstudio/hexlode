/**
 * What can travel through a pipeline: the item types that reach each node, and what each connection
 * lets in. The Studio checks a connection with it as it is drawn, and `check.ts` a whole file.
 */
import { topologicalOrder } from "./graph.ts";
import {
  describeTypes,
  firstFormat,
  FORMAT_LABELS,
  intersect,
  isSubset,
  narrowingLabel,
  union,
} from "./item-types.ts";
import type { AnyNodeCatalogueEntry, Connection, ItemTypeSet, NodeCatalogue, Pipeline, PipelineNode } from "./types.ts";

export type ConnectionCheck =
  | { status: "ok" }
  | { status: "narrows"; label: string; message: string }
  | { status: "refused"; message: string };

export interface ConnectionCandidate {
  source: string;
  sourcePort: string;
  target: string;
}

export interface PipelineAnalysis {
  /** What can enter each node, before its accepts narrow it. */
  inputs: Map<string, ItemTypeSet>;
  /** What can leave each port of each node, keyed `nodeId/portId`. */
  outputs: Map<string, ItemTypeSet>;
  /** The check for each existing connection. */
  connections: Map<string, ConnectionCheck>;
  /** Node ids in an order where every node follows the nodes that feed it. */
  order: string[];
}

const EMPTY: ItemTypeSet = new Set();

function definitionOf(catalogue: NodeCatalogue, node: PipelineNode) {
  const definition = catalogue.get(node.type);
  if (!definition) throw new Error(`Unknown node type: ${node.type}`);
  return definition;
}

function judge(produced: ItemTypeSet, target: AnyNodeCatalogueEntry, accepts: ItemTypeSet): ConnectionCheck {
  const entering = intersect(produced, accepts);
  if (entering.size === 0) {
    const needs = `${target.label} needs ${describeTypes(accepts)}.`;
    const format = firstFormat(accepts, "image");
    const producesImages = [...produced].some((type) => type.startsWith("image:"));
    const suggestion = format && producesImages ? ` Add Convert to ${FORMAT_LABELS[format]} before it.` : "";
    return { status: "refused", message: `${needs}${suggestion}` };
  }
  if (isSubset(produced, accepts)) return { status: "ok" };
  return {
    status: "narrows",
    label: narrowingLabel(entering),
    message: `Only ${describeTypes(entering, "and")} enter ${target.label}. Other items skip this branch.`,
  };
}

export function analysePipeline(pipeline: Pipeline, catalogue: NodeCatalogue): PipelineAnalysis {
  const order = topologicalOrder(pipeline);
  const nodes = nodesById(pipeline);
  const inputs = new Map<string, ItemTypeSet>();
  const outputs = new Map<string, ItemTypeSet>();
  const connections = new Map<string, ConnectionCheck>();

  for (const id of order) {
    const node = nodes.get(id) as PipelineNode;
    const definition = definitionOf(catalogue, node);
    const settings = definition.parseSettings(node.settings);
    const incoming = pipeline.connections.filter((connection) => connection.target === id);
    const input = union(incoming.map((c) => outputs.get(`${c.source}/${c.sourcePort}`) ?? EMPTY));
    inputs.set(id, input);
    const accepts = definition.hasInput ? definition.accepts(settings) : EMPTY;
    for (const connection of incoming) {
      const produced = outputs.get(`${connection.source}/${connection.sourcePort}`) ?? EMPTY;
      connections.set(connection.id, judge(produced, definition, accepts));
    }
    const entering = definition.hasInput ? intersect(input, accepts) : EMPTY;
    for (const port of definition.ports(settings)) {
      outputs.set(`${id}/${port.id}`, definition.produces(settings, entering, port.id));
    }
  }
  return { inputs, outputs, connections, order };
}

function reaches(pipeline: Pipeline, from: string, to: string): boolean {
  const pending = [from];
  const seen = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const connection of pipeline.connections) {
      if (connection.source === id) pending.push(connection.target);
    }
  }
  return false;
}

export function checkConnection(
  pipeline: Pipeline,
  catalogue: NodeCatalogue,
  candidate: ConnectionCandidate,
): ConnectionCheck {
  const source = pipeline.nodes.find((node) => node.id === candidate.source);
  const target = pipeline.nodes.find((node) => node.id === candidate.target);
  if (!source || !target) return { status: "refused", message: "Both nodes must exist." };
  const targetDefinition = definitionOf(catalogue, target);
  if (!targetDefinition.hasInput) {
    return {
      status: "refused",
      message: `${targetDefinition.label} starts a pipeline and has no input.`,
    };
  }
  if (source.id === target.id || reaches(pipeline, target.id, source.id)) {
    return { status: "refused", message: "This connection would create a loop." };
  }
  const duplicate = pipeline.connections.some(
    (connection: Connection) =>
      connection.source === candidate.source &&
      connection.sourcePort === candidate.sourcePort &&
      connection.target === candidate.target,
  );
  if (duplicate) return { status: "refused", message: "These nodes are already connected." };

  const analysis = analysePipeline(pipeline, catalogue);
  const produced = analysis.outputs.get(`${candidate.source}/${candidate.sourcePort}`) ?? EMPTY;
  const accepts = targetDefinition.accepts(targetDefinition.parseSettings(target.settings));
  return judge(produced, targetDefinition, accepts);
}

/** Item types the Files node takes: everything that at least one of its branches accepts. */
export function filesAccepts(pipeline: Pipeline, catalogue: NodeCatalogue, filesId: string) {
  const files = pipeline.nodes.find((node) => node.id === filesId);
  if (!files) return EMPTY;
  const filesDefinition = definitionOf(catalogue, files);
  const filesSettings = filesDefinition.parseSettings(files.settings);
  const branches = pipeline.connections
    .filter((connection) => connection.source === filesId)
    .map((connection) => {
      const target = nodesById(pipeline).get(connection.target) as PipelineNode;
      const definition = definitionOf(catalogue, target);
      const produced = filesDefinition.produces(filesSettings, EMPTY, connection.sourcePort);
      return intersect(produced, definition.accepts(definition.parseSettings(target.settings)));
    });
  return union(branches);
}

function nodesById(pipeline: Pipeline) {
  return new Map(pipeline.nodes.map((node) => [node.id, node]));
}
