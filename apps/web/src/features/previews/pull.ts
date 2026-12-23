/**
 * Walks a pipeline for its previews. The engine pushes the sample down every path, so a node that
 * several branches meet runs once per path; a preview shows one image per node. This walk pulls
 * instead: a node takes its inputs one at a time and stops once it has something to show, and a
 * node before it makes another item only when one after it asks. A combining node asks for all.
 * The engine still runs every step, one node at a time, with its step cache.
 */
import {
  compareOrder,
  createMemorySpillStore,
  entryKey,
  flowCombining,
  type FlowDeps,
  type FlowPlan,
  flowSource,
  type Item,
  outputKey,
} from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";

/** An item a node made, with the key that names it in the step cache. */
export interface Made {
  key: string;
  item: Item;
}

interface Placed extends Made {
  /** Where the engine sorts the item among those waiting at a combining node. */
  order: number[];
  /** The outputs and connections it came through, which settle equal orders as a run does. */
  path: number[];
}

interface NodeState {
  inputs: AsyncGenerator<Placed>;
  /** What the node made so far, by port. */
  outputs: Map<string, Placed[]>;
  /** The node has what its preview shows. */
  shown: boolean;
  /** No more input can arrive. */
  finished: boolean;
  reported: boolean;
}

interface PullOptions {
  pipeline: Pipeline;
  plan: FlowPlan;
  sample: Made;
  /** The node to have ready first. Only what it needs runs before it. */
  focus?: string;
  deps: Pick<FlowDeps, "services" | "cache" | "kinds" | "signal" | "emit">;
  /** Awaited before each step, so the worker can read its messages. */
  pause: () => Promise<void>;
  /** Sees every item a node makes, and the first item it was made from. */
  observe: (nodeId: string, made: Made, status: "processed" | "cached", input: Made) => void;
  /** Called once per node, as soon as it has something to show or can get nothing more. */
  ready: (nodeId: string) => Promise<void>;
}

/** Places what combining nodes make after everything else, as the engine does. */
const COMBINED_ORDER = 1e15;

/** The plan with one node alone after Files, so the engine runs that node and goes no further. */
function solo(plan: FlowPlan, nodeId: string): FlowPlan {
  const files = plan.nodes.get(plan.filesId);
  const node = plan.nodes.get(nodeId);
  if (!files || !node) throw new Error("The pipeline is missing a node.");
  const connection = { id: nodeId, source: plan.filesId, sourcePort: "out", target: nodeId };
  const nodes: FlowPlan["nodes"] = new Map();
  nodes.set(plan.filesId, { ...files, outgoing: new Map([["out", [connection]]]) });
  nodes.set(nodeId, { ...node, outgoing: new Map() });
  return { ...plan, nodes };
}

/** Runs the pipeline for its previews. Throws the signal's reason when it is aborted. */
export async function pullPreviews({
  pipeline,
  plan,
  sample,
  focus,
  deps,
  pause,
  observe,
  ready,
}: PullOptions): Promise<void> {
  const spill = createMemorySpillStore();
  const states = new Map<string, NodeState>();

  const stateOf = (nodeId: string) => {
    let state = states.get(nodeId);
    if (!state) {
      state = { inputs: arriving(nodeId), outputs: new Map(), shown: false, finished: false, reported: false };
      states.set(nodeId, state);
    }
    return state;
  };

  /** The items entering a node, made only as they are asked for. */
  async function* arriving(nodeId: string): AsyncGenerator<Placed> {
    for (const [place, connection] of pipeline.connections.entries()) {
      if (connection.target !== nodeId) continue;
      for (let index = 0; ; index += 1) {
        const made = await take(connection.source, connection.sourcePort, index);
        if (!made) break;
        yield { ...made, path: [...made.path, place] };
      }
    }
  }

  /** The item at this index on a node's port, running the node on more of its inputs if needed. */
  async function take(nodeId: string, port: string, index: number) {
    const state = stateOf(nodeId);
    for (;;) {
      const made = state.outputs.get(port)?.[index];
      if (made || state.finished) return made;
      await advance(nodeId);
    }
  }

  const keep = (state: NodeState, port: string, made: Placed) => {
    state.outputs.set(port, [...(state.outputs.get(port) ?? []), made]);
  };

  async function runEach(nodeId: string, state: NodeState, input: Placed) {
    const entry = entryKey(plan.nodes.get(nodeId)?.key ?? "", [input.key]);
    let index = 0;
    await flowSource(
      {
        ...deps,
        spill,
        plan: solo(plan, nodeId),
        observe: async (_nodeId, port, item, status) => {
          const made: Placed = {
            key: outputKey(entry, index),
            item,
            order: [...input.order, index],
            path: [...input.path, index],
          };
          index += 1;
          keep(state, port, made);
          observe(nodeId, made, status, input);
          // An image describes a node best, so one that passed on data keeps looking for an image. A
          // node that turns images into data makes the same kind from every image.
          if (item.meta.kind === "image" || input.item.meta.kind === "image") state.shown = true;
        },
      },
      { index: 0, key: input.key, meta: input.item.meta },
      async () => input.item,
    );
  }

  async function runCombining(nodeId: string, state: NodeState) {
    const arrived: Placed[] = [];
    for await (const input of state.inputs) arrived.push(input);
    const [first, ...others] = arrived.toSorted((a, b) => compareOrder(a.path, b.path));
    if (!first) return;
    for (const [place, { key, order, item }] of [first, ...others].entries()) {
      await spill.put(nodeId, { id: String(place).padStart(6, "0"), key, order }, item);
    }
    const waiting = await spill.list(nodeId);
    const entry = entryKey(
      plan.nodes.get(nodeId)?.key ?? "",
      waiting.map(({ key }) => key),
    );
    const base = COMBINED_ORDER + plan.combining.indexOf(nodeId);
    let index = 0;
    await pause();
    deps.signal.throwIfAborted();
    await flowCombining(
      {
        ...deps,
        spill,
        plan: solo(plan, nodeId),
        observe: async (_nodeId, port, item, status) => {
          // An input passed on unchanged keeps its key and its place.
          const passed = arrived.find((input) => input.item === item);
          const made: Placed = {
            key: passed?.key ?? outputKey(entry, index),
            item,
            order: passed?.order ?? [base, index],
            path: [base, index],
          };
          index += 1;
          keep(state, port, made);
          observe(nodeId, made, status, passed ?? first);
        },
      },
      nodeId,
    );
  }

  /** Runs a node on its next input, or finds that there is none. */
  async function advance(nodeId: string) {
    const state = stateOf(nodeId);
    if (plan.nodes.get(nodeId)?.definition.mode === "all") {
      await runCombining(nodeId, state);
      state.finished = true;
    } else {
      const next = await state.inputs.next();
      if (next.done) {
        state.finished = true;
      } else {
        await pause();
        deps.signal.throwIfAborted();
        await runEach(nodeId, state, next.value);
      }
    }
    // A step cut short by the signal has made nothing, which says nothing about the node.
    deps.signal.throwIfAborted();
    if (state.reported || !(state.shown || state.finished)) return;
    state.reported = true;
    await ready(nodeId);
  }

  const files = stateOf(plan.filesId);
  const start: Placed = { ...sample, order: [0], path: [] };
  for (const port of plan.nodes.get(plan.filesId)?.outgoing.keys() ?? []) keep(files, port, start);
  files.shown = true;
  files.finished = true;
  await ready(plan.filesId);

  const order = focus !== undefined && plan.nodes.has(focus) ? [focus, ...plan.order] : plan.order;
  for (const nodeId of order) {
    const state = stateOf(nodeId);
    while (!state.shown && !state.finished) await advance(nodeId);
  }
}
