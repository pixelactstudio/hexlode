/**
 * The pipeline being edited in the Studio: nodes, connections, selection and undo history.
 * Plain TypeScript; the canvas and inspector subscribe to it.
 */
import {
  analysePipeline,
  checkConnection,
  type ConnectionCandidate,
  type ConnectionCheck,
  type NodeRegistry,
} from "@hexlode/core/engine";
import { type CustomNodeDescription, customNodeType } from "@hexlode/core/nodes";
import {
  type Connection,
  type CustomNodeManifest,
  type CustomNodeRequirement,
  customNodeDefaults,
  exportPipelineFile,
  importPipelineFile,
  type NamedPipeline,
  type Pipeline,
  type PipelineNode,
  type PipelineRequirements,
  type PipelineTool,
} from "@hexlode/format";
import {
  customNodeHash,
  pruneRequirements,
  usedCustomNodes,
  withCustomNodeTypes,
  withRequirement,
} from "#/features/custom-nodes/registry";
import { DUPLICATE_OFFSET, MAX_UNDO_STEPS, SETTINGS_UNDO_WINDOW_MS } from "#/features/studio/constants";
import { makeRoom, type RoomOptions } from "#/features/studio/layout";
import { describeTool, findPin, labelPin, pinField, prunePins, togglePin } from "#/features/pipeline-tools/pins";

export interface StudioState {
  pipeline: Pipeline;
  name: string;
  /**
   * How the pipeline shows as a tool: its title, description and pinned settings. Edited here as
   * undoable changes; pins go with the nodes and settings they name.
   */
  tool?: PipelineTool;
  /**
   * The custom nodes the pipeline lists: those of the file or link it came from, and those added
   * since. Adding a custom node lists its module; removing its last node drops it, undoably.
   */
  requires?: PipelineRequirements;
  /**
   * The node types the Studio knows: the built-in ones, custom nodes whose manifests are known,
   * and every other custom node as an unloaded one.
   */
  registry: NodeRegistry;
  /** The manifests of the custom nodes described so far, by SHA-256. */
  customNodes: Readonly<Record<string, CustomNodeManifest>>;
  savedId: string | null;
  dirty: boolean;
  /** The selected nodes, in the order they were selected. */
  selectedNodeIds: string[];
  /** The selected node the inspector shows: the last one selected, unless asked otherwise. */
  selectedNodeId: string | null;
  checks: Record<string, ConnectionCheck>;
  canUndo: boolean;
  canRedo: boolean;
}

type Selection = Pick<StudioState, "selectedNodeIds" | "selectedNodeId">;

/** What one undo step brings back: the pipeline, its tool and the custom nodes it lists. */
interface Snapshot {
  pipeline: Pipeline;
  tool: PipelineTool | undefined;
  requires: PipelineRequirements | undefined;
}

/** A custom node to add from the Hub: where it is published, its module's hash and manifest. */
export interface CustomNodeChoice extends CustomNodeRequirement {
  manifest: CustomNodeManifest;
}

/** The fold key of edits to the tool's title and description. */
const TOOL_FOLD = "\u0000tool";

const EMPTY: Pipeline = { nodes: [], connections: [] };

/** The nodes of `ids` that are in the pipeline, with `primary` in the inspector when it is one of them. */
function selectionIn(pipeline: Pipeline, ids: readonly string[], primary: string | null | undefined): Selection {
  const existing = new Set(pipeline.nodes.map((node) => node.id));
  const selectedNodeIds = [...new Set(ids)].filter((id) => existing.has(id));
  const selectedNodeId = primary && selectedNodeIds.includes(primary) ? primary : (selectedNodeIds.at(-1) ?? null);
  return { selectedNodeIds, selectedNodeId };
}

/** The pipeline with the nodes around `nodeId` moved to make room for it. */
function withRoom(pipeline: Pipeline, nodeId: string, room: RoomOptions): Pipeline {
  const moved = makeRoom(pipeline, nodeId, room);
  return {
    ...pipeline,
    nodes: pipeline.nodes.map((node) => (moved[node.id] ? { ...node, position: moved[node.id] } : node)),
  };
}

export function createStudioStore(base: NodeRegistry, now: () => number = () => Date.now()) {
  const listeners = new Set<() => void>();
  /** Custom nodes whose manifests are known, by SHA-256. Knowledge, not an edit: never undone. */
  const described = new Map<string, CustomNodeDescription>();
  /** Where custom nodes added from the Hub are published, by SHA-256, for adding them again. */
  const publishedAs = new Map<string, string>();
  let registry = withCustomNodeTypes(base);
  let past: Snapshot[] = [];
  let future: Snapshot[] = [];
  let lastSettingsEdit: { nodeId: string; at: number } | null = null;
  /** The text pasted last and how many times, so each paste lands further along. */
  let lastPaste: { text: string; count: number } | null = null;
  let counter = 0;
  let state: StudioState = {
    pipeline: EMPTY,
    name: "Untitled pipeline",
    savedId: null,
    dirty: false,
    selectedNodeIds: [],
    selectedNodeId: null,
    checks: {},
    canUndo: false,
    canRedo: false,
    registry,
    customNodes: {},
  };

  const checksOf = (pipeline: Pipeline) => {
    try {
      return Object.fromEntries(analysePipeline(pipeline, registry).connections);
    } catch {
      return {};
    }
  };

  /** A selection of nodes that exist in `pipeline`, with its primary node among them. */
  const emit = (changes: Partial<StudioState>) => {
    state = { ...state, ...changes, canUndo: past.length > 0, canRedo: future.length > 0 };
    for (const listener of listeners) listener();
  };

  /**
   * Records the current pipeline, or `before`, with the tool for undo. Quick changes with the same
   * `foldKey`, such as settings edits to one node, become one undo step.
   */
  const record = (foldKey: string | undefined, before: Pipeline = state.pipeline) => {
    const fold =
      foldKey !== undefined &&
      lastSettingsEdit?.nodeId === foldKey &&
      now() - lastSettingsEdit.at < SETTINGS_UNDO_WINDOW_MS;
    if (!fold) {
      past = [...past, { pipeline: before, tool: state.tool, requires: state.requires }].slice(-MAX_UNDO_STEPS);
    }
    future = [];
    lastSettingsEdit = foldKey ? { nodeId: foldKey, at: now() } : null;
  };

  /**
   * Records an undo step, then replaces the pipeline. Pins of removed nodes go with them, and so
   * do the listed modules of custom nodes whose last node was removed. `requires` lists modules
   * the change adds.
   */
  const change = (
    pipeline: Pipeline,
    options: { foldKey?: string; before?: Pipeline; requires?: PipelineRequirements } = {},
  ) => {
    const requires = pruneRequirements(options.requires ?? state.requires, state.pipeline, pipeline);
    record(options.foldKey, options.before);
    emit({
      pipeline,
      requires,
      tool: prunePins(state.tool, pipeline, registry),
      dirty: true,
      checks: checksOf(pipeline),
      ...selectionIn(pipeline, state.selectedNodeIds, state.selectedNodeId),
    });
  };

  /** Records an undo step, then replaces the tool. Nothing is recorded when it stays the same. */
  const changeTool = (tool: PipelineTool | undefined, foldKey?: string) => {
    const next = prunePins(tool, state.pipeline, registry);
    if (JSON.stringify(next) === JSON.stringify(state.tool)) return;
    record(foldKey);
    emit({ tool: next, dirty: true });
  };

  /** Brings back a recorded pipeline, tool and listed custom nodes, for undo and redo. */
  const restore = ({ pipeline, tool, requires }: Snapshot) => {
    lastSettingsEdit = null;
    emit({
      pipeline,
      tool,
      requires,
      dirty: true,
      checks: checksOf(pipeline),
      ...selectionIn(pipeline, state.selectedNodeIds, state.selectedNodeId),
    });
  };

  const nextId = (type: string) => {
    // A custom node's type holds its 64-character hash, too long for an id.
    const prefix = customNodeHash(type) ? "custom" : type;
    let id: string;
    do {
      counter += 1;
      id = `${prefix}-${counter}`;
    } while (state.pipeline.nodes.some((node) => node.id === id));
    return id;
  };

  /** Tells the store what these custom nodes are, so it can check, describe and add them. */
  const describe = (nodes: readonly CustomNodeDescription[]) => {
    const fresh = nodes.filter((node) => !described.has(node.sha256));
    if (fresh.length === 0) return;
    for (const { sha256, manifest } of fresh) described.set(sha256, { sha256, manifest });
    registry = withCustomNodeTypes(base, [...described.values()]);
    emit({
      registry,
      customNodes: Object.fromEntries([...described].map(([sha256, node]) => [sha256, node.manifest])),
      checks: checksOf(state.pipeline),
    });
  };

  /**
   * A new node of a type, with its default settings, and the pipeline's `requires` with its
   * module listed when it is a custom node. Null for a custom node the store cannot say where to
   * get, or a type it does not know.
   */
  const newNode = (type: string, position: { x: number; y: number }) => {
    if (!registry.get(type)) return null;
    const sha256 = customNodeHash(type);
    let requires = state.requires;
    let settings: Record<string, unknown> = {};
    if (sha256) {
      const id = state.requires?.customNodes.find((node) => node.sha256 === sha256)?.id ?? publishedAs.get(sha256);
      if (!id) return null;
      requires = withRequirement(state.requires, { id, sha256 });
      const manifest = described.get(sha256)?.manifest;
      if (manifest) settings = customNodeDefaults(manifest.settings);
    }
    const node: PipelineNode = { id: nextId(type), type, settings, position };
    return { node, requires };
  };

  const isStart = (node: PipelineNode) => registry.get(node.type)?.hasInput === false;

  /** The first output of a node, from its settings. */
  const firstPort = (nodeId: string, pipeline: Pipeline = state.pipeline) => {
    const node = pipeline.nodes.find((candidate) => candidate.id === nodeId);
    const definition = node && registry.get(node.type);
    try {
      if (definition) return definition.ports(definition.parseSettings(node.settings))[0]?.id;
    } catch {
      // Invalid settings fall back to the usual output.
    }
    return "out";
  };

  /**
   * Adds copies of nodes with new ids, moved by `offset`, and the connections between them, as
   * one undo step. Files is never copied. Selects the copies and returns their ids.
   */
  const addCopies = (
    nodes: PipelineNode[],
    connections: Connection[],
    offset: number,
    /** The custom nodes the copied nodes' file lists, such as pasted text. */
    listed?: PipelineRequirements,
  ) => {
    // A custom node is copied with its module listed, or not at all.
    let requires = state.requires;
    const copied = nodes.filter((node) => {
      if (!registry.get(node.type) || isStart(node)) return false;
      const sha256 = customNodeHash(node.type);
      if (!sha256) return true;
      const requirement = [...(state.requires?.customNodes ?? []), ...(listed?.customNodes ?? [])].find(
        (candidate) => candidate.sha256 === sha256,
      );
      if (requirement) requires = withRequirement(requires, requirement);
      return requirement !== undefined;
    });
    if (copied.length === 0) return [];
    const ids = new Map<string, string>();
    const added: PipelineNode[] = [];
    for (const node of copied) {
      const id = nextId(node.type);
      ids.set(node.id, id);
      added.push({
        ...node,
        id,
        settings: structuredClone(node.settings),
        position: { x: node.position.x + offset, y: node.position.y + offset },
      });
    }
    const links = connections.flatMap((connection) => {
      const source = ids.get(connection.source);
      const target = ids.get(connection.target);
      if (!source || !target) return [];
      const { sourcePort } = connection;
      return [{ id: `${source}-${sourcePort}-${target}`, source, sourcePort, target }];
    });
    const next = {
      nodes: [...state.pipeline.nodes, ...added],
      connections: [...state.pipeline.connections, ...links],
    };
    const copies = added.map((node) => node.id);
    change(next, { requires });
    emit(selectionIn(state.pipeline, copies, copies.at(-1)));
    return copies;
  };

  /** Removes nodes with their connections, and other connections, as one undo step. */
  const removeElements = ({ nodes = [], connections = [] }: { nodes?: string[]; connections?: string[] }) => {
    const removable = new Set(
      state.pipeline.nodes.filter((node) => nodes.includes(node.id) && !isStart(node)).map((node) => node.id),
    );
    const cut = new Set(connections);
    const kept = state.pipeline.connections.filter(
      (connection) => !cut.has(connection.id) && !removable.has(connection.source) && !removable.has(connection.target),
    );
    if (removable.size === 0 && kept.length === state.pipeline.connections.length) return;
    change({
      nodes: state.pipeline.nodes.filter((node) => !removable.has(node.id)),
      connections: kept,
    });
  };

  /**
   * `pipeline` with node `nodeId` spliced into connection `connectionId`: the connection's source
   * feeds the node, and the node's first output feeds the connection's target. Refused unless
   * the node has no connections and both halves are allowed.
   */
  const splice = (
    pipeline: Pipeline,
    connectionId: string,
    nodeId: string,
  ): { check: ConnectionCheck; pipeline?: Pipeline } => {
    const connection = pipeline.connections.find((candidate) => candidate.id === connectionId);
    const node = pipeline.nodes.find((candidate) => candidate.id === nodeId);
    const definition = node && registry.get(node.type);
    if (!connection || !node || !definition) {
      return { check: { status: "refused", message: "The connection or the node is missing." } };
    }
    if (!definition.hasInput) {
      return { check: { status: "refused", message: `${definition.label} has no input.` } };
    }
    const connected = pipeline.connections.some(
      (candidate) => candidate.source === nodeId || candidate.target === nodeId,
    );
    if (connected) {
      return {
        check: {
          status: "refused",
          message: `Disconnect ${definition.label} before dropping it on a connection.`,
        },
      };
    }
    const { source, sourcePort, target } = connection;
    const into = { id: `${source}-${sourcePort}-${nodeId}`, source, sourcePort, target: nodeId };
    const without = {
      ...pipeline,
      connections: pipeline.connections.filter((candidate) => candidate.id !== connectionId),
    };
    const first = checkConnection(without, registry, into);
    if (first.status === "refused") return { check: first };
    const withFirst = { ...without, connections: [...without.connections, into] };
    const port = firstPort(nodeId, withFirst) ?? "out";
    const out = { id: `${nodeId}-${port}-${target}`, source: nodeId, sourcePort: port, target };
    const second = checkConnection(withFirst, registry, out);
    if (second.status === "refused") return { check: second };
    const index = pipeline.connections.findIndex((candidate) => candidate.id === connectionId);
    return {
      check: first.status === "narrows" ? first : second,
      pipeline: {
        ...pipeline,
        connections: [...pipeline.connections.slice(0, index), into, out, ...pipeline.connections.slice(index + 1)],
      },
    };
  };

  /** `pipeline` with room made around a node just put into a connection. */
  const duplicateNodes = (nodeIds: string[]) => {
    const ids = new Set(nodeIds);
    return addCopies(
      state.pipeline.nodes.filter((node) => ids.has(node.id)),
      state.pipeline.connections,
      DUPLICATE_OFFSET,
    );
  };

  return {
    getState: () => state,
    /** The pipeline with its name, and the tool and custom nodes it came with, for saving. */
    named(): NamedPipeline {
      const { name, pipeline, tool, requires } = state;
      return {
        name,
        pipeline,
        ...(tool === undefined ? {} : { tool }),
        ...(requires === undefined ? {} : { requires }),
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Replaces the pipeline and clears undo. A restored draft with changes loads as dirty. */
    load(
      { name, pipeline, tool, requires }: NamedPipeline,
      savedId: string | null = null,
      { dirty = false }: { dirty?: boolean } = {},
    ) {
      past = [];
      future = [];
      lastSettingsEdit = null;
      lastPaste = null;
      emit({
        pipeline,
        name,
        tool: prunePins(tool, pipeline, registry),
        requires,
        savedId,
        dirty,
        selectedNodeIds: [],
        selectedNodeId: null,
        checks: checksOf(pipeline),
      });
    },
    /**
     * Replaces the pipeline and its tool together as one undo step, keeping the undo history, as
     * when Describe composes a pipeline. Undo brings back both. `name`, when given, renames the
     * pipeline; names are not part of undo. Modules of custom nodes the new pipeline no longer
     * uses leave `requires`. Clears the selection.
     */
    replacePipeline({ pipeline, tool, name }: { pipeline: Pipeline; tool?: PipelineTool; name?: string }) {
      const requires = pruneRequirements(state.requires, state.pipeline, pipeline);
      record(undefined);
      emit({
        pipeline,
        requires,
        tool: prunePins(tool, pipeline, registry),
        ...(name === undefined ? {} : { name }),
        dirty: true,
        checks: checksOf(pipeline),
        selectedNodeIds: [],
        selectedNodeId: null,
      });
    },
    /**
     * Adds a node with default settings, listing its module for a custom node. Returns null for a
     * second Files node, or a custom node the store cannot say where to get.
     */
    addNode(type: string, position: { x: number; y: number }) {
      const definition = registry.get(type);
      if (!definition) return null;
      if (!definition.hasInput && state.pipeline.nodes.some(isStart)) return null;
      const made = newNode(type, position);
      if (!made) return null;
      const { id } = made.node;
      change({ ...state.pipeline, nodes: [...state.pipeline.nodes, made.node] }, { requires: made.requires });
      emit(selectionIn(state.pipeline, [id], id));
      return id;
    },
    /**
     * Tells the store what custom nodes are, from their checked modules, so it can check their
     * connections, show their settings and add them. Not an edit: nothing is recorded for undo.
     */
    describeCustomNodes(nodes: readonly CustomNodeDescription[]) {
      describe(nodes);
    },
    /**
     * Adds a custom node from the Hub with its manifest's defaults, and lists its module in
     * `requires`, as one undo step. Returns the new node's id.
     */
    addCustomNode({ id, sha256, manifest }: CustomNodeChoice, position: { x: number; y: number }) {
      describe([{ sha256, manifest }]);
      if (!state.requires?.customNodes.some((node) => node.sha256 === sha256)) publishedAs.set(sha256, id);
      const type = customNodeType(sha256);
      const made = newNode(type, position);
      if (!made) return null;
      const requires = withRequirement(made.requires, { id, sha256 });
      change({ ...state.pipeline, nodes: [...state.pipeline.nodes, made.node] }, { requires });
      emit(selectionIn(state.pipeline, [made.node.id], made.node.id));
      return made.node.id;
    },
    /** The custom nodes the pipeline uses whose manifests the store does not know yet. */
    undescribedCustomNodes(): CustomNodeRequirement[] {
      const listed = new Map(state.requires?.customNodes.map((node) => [node.sha256, node]));
      return usedCustomNodes(state.pipeline).flatMap((sha256) => {
        const requirement = listed.get(sha256);
        return requirement && !described.has(sha256) ? [requirement] : [];
      });
    },
    /** Copies a node and its settings next to it. Returns null for Files. */
    duplicateNode(nodeId: string) {
      return duplicateNodes([nodeId])[0] ?? null;
    },
    /**
     * Copies nodes with their settings and the connections between them next to the originals,
     * as one undo step, and selects the copies. Files is never copied.
     */
    duplicateNodes,
    /** The selected nodes and the connections between them as a pipeline file, or null. */
    copySelection() {
      const ids = new Set(state.selectedNodeIds);
      const nodes = state.pipeline.nodes.filter((node) => ids.has(node.id) && !isStart(node));
      if (nodes.length === 0) return null;
      const copied = new Set(nodes.map((node) => node.id));
      const connections = state.pipeline.connections.filter(
        (connection) => copied.has(connection.source) && copied.has(connection.target),
      );
      // Copied custom nodes take their listed modules, so the text pastes anywhere.
      const used = new Set(usedCustomNodes({ nodes, connections }));
      const customNodes = state.requires?.customNodes.filter((node) => used.has(node.sha256)) ?? [];
      return exportPipelineFile({
        name: state.name,
        pipeline: { nodes, connections },
        ...(customNodes.length > 0 ? { requires: { customNodes } } : {}),
      });
    },
    /**
     * Adds the nodes of a pipeline file, such as one from `copySelection`, with new ids and
     * moved along, as one undo step. Returns their ids: none when the text is not a pipeline.
     */
    paste(text: string) {
      let named: NamedPipeline;
      try {
        named = importPipelineFile(text, registry);
      } catch {
        return [];
      }
      const { pipeline } = named;
      const count = lastPaste?.text === text ? lastPaste.count + 1 : 1;
      const pasted = addCopies(pipeline.nodes, pipeline.connections, DUPLICATE_OFFSET * count, named.requires);
      if (pasted.length > 0) lastPaste = { text, count };
      return pasted;
    },
    /**
     * Adds a node and connects an output of another node to it, as one step: `sourcePort`, or
     * else the first output of that node. The new node stays unconnected when the connection is
     * refused.
     */
    addNodeAfter(
      type: string,
      sourceId: string,
      position: { x: number; y: number },
      sourcePort: string = firstPort(sourceId),
    ) {
      const definition = registry.get(type);
      if (!definition || !definition.hasInput) return null;
      const made = newNode(type, position);
      if (!made) return null;
      const { id } = made.node;
      const withNode = { ...state.pipeline, nodes: [...state.pipeline.nodes, made.node] };
      const candidate = { source: sourceId, sourcePort, target: id };
      const check = checkConnection(withNode, registry, candidate);
      change(
        check.status === "refused"
          ? withNode
          : {
              ...withNode,
              connections: [...withNode.connections, { id: `${sourceId}-${sourcePort}-${id}`, ...candidate }],
            },
        { requires: made.requires },
      );
      emit(selectionIn(state.pipeline, [id], id));
      return { id, check };
    },
    /**
     * What each node type would make of an output of a node, by type: `sourcePort`, or else the
     * first output. Node types without an input are left out.
     */
    checksAfter(sourceId: string, sourcePort: string = firstPort(sourceId) ?? "out") {
      const checks: Record<string, ConnectionCheck> = {};
      const probe = `${sourceId}\u0000candidate`;
      for (const definition of registry.list()) {
        if (!definition.hasInput) continue;
        const pipeline = {
          ...state.pipeline,
          nodes: [
            ...state.pipeline.nodes,
            { id: probe, type: definition.type, settings: {}, position: { x: 0, y: 0 } },
          ],
        };
        try {
          checks[definition.type] = checkConnection(pipeline, registry, {
            source: sourceId,
            sourcePort,
            target: probe,
          });
        } catch {
          // A pipeline that cannot be analysed offers no advice.
        }
      }
      return checks;
    },
    /** Whether a node can be dropped into a connection, without changing anything. */
    checkInsert(connectionId: string, nodeId: string) {
      return splice(state.pipeline, connectionId, nodeId).check;
    },
    /**
     * Splits a connection so its source feeds the node and the node feeds its target, as one undo
     * step: back to `before` when given (the pipeline before a drag), else the current one.
     * Changes nothing when refused.
     */
    insertNode(connectionId: string, nodeId: string, { before, room }: { before?: Pipeline; room?: RoomOptions } = {}) {
      const { check, pipeline } = splice(state.pipeline, connectionId, nodeId);
      if (pipeline) change(room ? withRoom(pipeline, nodeId, room) : pipeline, { before });
      return check;
    },
    /**
     * Adds a node into a connection as one undo step. When the connection refuses the node, it
     * is added unconnected where it was dropped.
     */
    addNodeInto(type: string, connectionId: string, position: { x: number; y: number }, room?: RoomOptions) {
      const definition = registry.get(type);
      if (!definition || !definition.hasInput) return null;
      const made = newNode(type, position);
      if (!made) return null;
      const { id } = made.node;
      const withNode = { ...state.pipeline, nodes: [...state.pipeline.nodes, made.node] };
      const { check, pipeline } = splice(withNode, connectionId, id);
      change(pipeline && room ? withRoom(pipeline, id, room) : (pipeline ?? withNode), {
        requires: made.requires,
      });
      emit(selectionIn(state.pipeline, [id], id));
      return { id, check };
    },
    /** Moves nodes as one undo step, such as a tidy layout. Records nothing when none moves. */
    placeNodes(positions: Record<string, { x: number; y: number }>) {
      const moves = state.pipeline.nodes.some((node) => {
        const to = positions[node.id];
        return to && (to.x !== node.position.x || to.y !== node.position.y);
      });
      if (!moves) return;
      change({
        ...state.pipeline,
        nodes: state.pipeline.nodes.map((node) =>
          positions[node.id] ? { ...node, position: positions[node.id] } : node,
        ),
      });
    },
    /** Moves nodes by a step, such as an arrow key press. Quick nudges are one undo step. */
    nudgeNodes(nodeIds: readonly string[], by: { x: number; y: number }) {
      const ids = new Set(nodeIds);
      if (!state.pipeline.nodes.some((node) => ids.has(node.id))) return;
      change(
        {
          ...state.pipeline,
          nodes: state.pipeline.nodes.map((node) =>
            ids.has(node.id) ? { ...node, position: { x: node.position.x + by.x, y: node.position.y + by.y } } : node,
          ),
        },
        { foldKey: `\u0000nudge:${[...ids].toSorted().join()}` },
      );
    },
    disconnectNode(nodeId: string) {
      const kept = state.pipeline.connections.filter(
        (connection) => connection.source !== nodeId && connection.target !== nodeId,
      );
      if (kept.length === state.pipeline.connections.length) return;
      change({ ...state.pipeline, connections: kept });
    },
    check(candidate: ConnectionCandidate) {
      return checkConnection(state.pipeline, registry, candidate);
    },
    connect(candidate: ConnectionCandidate): ConnectionCheck {
      const check = checkConnection(state.pipeline, registry, candidate);
      if (check.status === "refused") return check;
      const id = `${candidate.source}-${candidate.sourcePort}-${candidate.target}`;
      change({
        ...state.pipeline,
        connections: [...state.pipeline.connections, { id, ...candidate }],
      });
      return check;
    },
    removeElements,
    removeNodes(ids: string[]) {
      removeElements({ nodes: ids });
    },
    removeConnections(ids: string[]) {
      removeElements({ connections: ids });
    },
    updateSettings(nodeId: string, settings: Record<string, unknown>) {
      const node = state.pipeline.nodes.find((candidate) => candidate.id === nodeId);
      const definition = node && registry.get(node.type);
      if (!node || !definition) return;
      const merged = { ...node.settings, ...settings };
      try {
        definition.parseSettings(merged);
      } catch {
        return;
      }
      const ports = new Set(definition.ports(definition.parseSettings(merged)).map((port) => port.id));
      change(
        {
          nodes: state.pipeline.nodes.map((candidate) =>
            candidate.id === nodeId ? { ...candidate, settings: merged } : candidate,
          ),
          // A Filter rule that was removed takes its connections with it.
          connections: state.pipeline.connections.filter(
            (connection) => connection.source !== nodeId || ports.has(connection.sourcePort),
          ),
        },
        { foldKey: nodeId },
      );
    },
    /** Moves nodes without an undo step. Call `commitMove` when the drag ends. */
    moveNodes(positions: Record<string, { x: number; y: number }>) {
      state = {
        ...state,
        pipeline: {
          ...state.pipeline,
          nodes: state.pipeline.nodes.map((node) =>
            positions[node.id] ? { ...node, position: positions[node.id] } : node,
          ),
        },
      };
      for (const listener of listeners) listener();
    },
    commitMove(before: Pipeline) {
      record(undefined, before);
      emit({ dirty: true });
    },
    /**
     * Pins a setting of a node for the tool, or unpins it, as one undo step. The first pin makes
     * the tool, titled after the pipeline. Returns whether the setting is pinned afterwards.
     */
    togglePin(nodeId: string, setting: string) {
      const node = state.pipeline.nodes.find((candidate) => candidate.id === nodeId);
      // Only settings a tool page can show are pinned; a pin from elsewhere can still be removed.
      if (!node || (!findPin(state.tool, nodeId, setting) && !pinField(registry, node, setting))) {
        return false;
      }
      changeTool(togglePin(state.tool, nodeId, setting, state.name));
      return Boolean(state.tool?.pinned.some((pin) => pin.node === nodeId && pin.setting === setting));
    },
    /** Names a pinned setting on the tool page; a blank label uses the setting's own name. */
    labelPin(nodeId: string, setting: string, label: string) {
      if (!state.tool) return;
      changeTool(labelPin(state.tool, nodeId, setting, label), `\u0000pin:${nodeId}:${setting}`);
    },
    /** Sets the tool's title or description, making the tool when there is none. */
    describeTool(changes: { title?: string; description?: string }) {
      changeTool(describeTool(state.tool, changes, state.name), TOOL_FOLD);
    },
    /** Makes the tool, titled after the pipeline, when there is none yet. */
    ensureTool() {
      if (!state.tool) changeTool(describeTool(undefined, {}, state.name));
    },
    /** Removes the tool and its pins, so links open the pipeline's usual page. */
    removeTool() {
      changeTool(undefined);
    },
    /** Selects one node, or none. */
    select(nodeId: string | null) {
      emit(selectionIn(state.pipeline, nodeId ? [nodeId] : [], nodeId));
    },
    /** Selects several nodes. The inspector shows `primary`, or else the last one. */
    setSelection(nodeIds: string[], primary?: string | null) {
      const next = selectionIn(state.pipeline, nodeIds, primary ?? state.selectedNodeId);
      const same =
        next.selectedNodeId === state.selectedNodeId &&
        next.selectedNodeIds.length === state.selectedNodeIds.length &&
        next.selectedNodeIds.every((id, index) => id === state.selectedNodeIds[index]);
      if (!same) emit(next);
    },
    rename(name: string) {
      emit({ name, dirty: true });
    },
    markSaved(savedId: string, name: string) {
      emit({ savedId, name, dirty: false });
    },
    undo() {
      const previous = past.at(-1);
      if (!previous) return;
      past = past.slice(0, -1);
      future = [{ pipeline: state.pipeline, tool: state.tool, requires: state.requires }, ...future];
      restore(previous);
    },
    redo() {
      const next = future[0];
      if (!next) return;
      future = future.slice(1);
      past = [...past, { pipeline: state.pipeline, tool: state.tool, requires: state.requires }];
      restore(next);
    },
  };
}

export type StudioStore = ReturnType<typeof createStudioStore>;
