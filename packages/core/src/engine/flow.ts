/**
 * Moves items through a pipeline. One call handles one source item (or one combining node) and
 * carries it depth first through every branch, so pixels stay in the thread that decoded them.
 * Runs inline in tests and inside workers in the app.
 *
 * A host with idle threads can lend them to a flow (`FlowDeps.overlap`). The walk then goes on to
 * the next branch while the last step of a branch runs elsewhere. Files are still written in the
 * order of the walk, so their order and names do not depend on which step finished first.
 */
import { settingsOf } from "./compatibility.ts";
import { itemType, topologicalOrder } from "@hexlode/format";
import { DECODE_MS_PER_MEGAPIXEL, megapixels } from "./cost.ts";
import { failureCode, faultOf } from "./fault.ts";
import { entryKey, nodeKey, outputKey, stableStringify } from "./keys.ts";
import { payloadBytes } from "./payload.ts";
import type { StepCache, StepCacheEntry } from "./step-cache.ts";
import type { SpilledEntry, SpillStore } from "./stores.ts";
import type {
  FailedInput,
  AnyNodeDefinition,
  Connection,
  EngineServices,
  ImageFormat,
  Item,
  ItemKind,
  ItemKindHandler,
  ItemMeta,
  ItemTypeSet,
  NodeContext,
  NodeRegistry,
  NodeOutput,
  NodeResult,
  PassedInput,
  NodeWarning,
  Pipeline,
  PipelineNode,
  RunEvent,
} from "./types.ts";

export interface SourceItem {
  index: number;
  /** Identifies the source file across runs. Part of every step cache key. */
  key: string;
  meta: ItemMeta;
  /** The file itself, for hosts that read it in a worker. */
  file?: Blob;
  /** Builds the item, for hosts that run inline. */
  load?: () => Promise<Item>;
}

interface PlannedNode {
  node: PipelineNode;
  definition: AnyNodeDefinition;
  settings: Record<string, unknown>;
  key: string;
  accepts: ItemTypeSet;
  outgoing: Map<string, Connection[]>;
  /** Everything after this node only delivers, so a branch that enters it may overlap the walk. */
  ending: boolean;
}

export interface FlowPlan {
  nodes: Map<string, PlannedNode>;
  order: string[];
  filesId: string;
  /** Combining nodes, in pipeline order. */
  combining: string[];
  /** For each delivering node, the combining nodes that must finish before it can deliver. */
  deliveries: Map<string, string[]>;
}

export type KindHandlers = Partial<Record<ItemKind, ItemKindHandler>>;

/** What a branch tells the flow about work it gave to another thread. */
export interface OverlapSignals {
  /** The work now runs elsewhere, so this thread is free for the next branch. */
  handedOver: () => void;
  /** Time the branch spent waiting instead of working, left out of its node's time. */
  waited: (ms: number) => void;
}

/** Lets the last steps of branches run at the same time as the walk. */
export interface FlowOverlap {
  /** How many branches may be unfinished beside the walk, which bounds the memory they hold. */
  limit: number;
  /** The services for one step of such a branch. They run on this thread when no other is idle. */
  services: (services: EngineServices, signals: OverlapSignals) => EngineServices;
}

export interface FlowDeps {
  plan: FlowPlan;
  services: EngineServices;
  spill: SpillStore;
  cache?: StepCache;
  kinds?: KindHandlers;
  signal: AbortSignal;
  emit: (event: RunEvent) => void;
  /** Sees every item a node produces. Live previews use it to render thumbnails. */
  observe?: (nodeId: string, port: string, item: Item, status: "processed" | "cached") => Promise<void>;
  /** Absent on hosts with one thread, where every branch waits for the one before it. */
  overlap?: FlowOverlap;
}

/** A delivering node's work on one item, kept to deliver the same item again without redoing it. */
interface Made {
  outputs: Described[];
  writes: { name: string; bytes: Uint8Array }[];
  warnings: NodeWarning[];
}

/** What one flow keeps track of while it walks. */
interface FlowState {
  /** Names the flow within its run. */
  origin: string;
  /** Items this flow sent to combining nodes. */
  arrivals: number;
  /** Branches started so far. */
  started: number;
  /** Finished and running deliveries, by node type and item key, and the branch each is in. */
  made: Map<string, { place: number; delivery: Promise<Made | undefined> }>;
  /** Settles once a step has run and its result is in the step cache, by entry key. */
  running: Map<string, Promise<void>>;
  /** Branches running beside the walk. They never reject; what they throw goes to `failures`. */
  branches: Set<Promise<void>>;
  /** Settles once every branch started so far has written its files. */
  turn: Promise<void>;
  /** Settles once every step cache write started so far has ended. */
  storing: Promise<void>;
  failures: unknown[];
}

interface Walk extends FlowDeps {
  flow: FlowState;
  /** Set inside a branch that runs beside the walk. */
  branch?: { place: number; before: Promise<void>; handedOver: () => void };
}

interface ItemRef {
  key: string;
  meta: ItemMeta;
  order: number[];
  /** Rough time to make the item again from the nearest stored result. */
  rebuildMs: number;
  get: () => Promise<Item>;
  release: () => void;
}

const COMBINING_ORDER = 1e15;

function ancestors(pipeline: Pipeline, nodeId: string) {
  const found = new Set<string>();
  const pending = [nodeId];
  while (pending.length > 0) {
    const id = pending.pop() as string;
    for (const connection of pipeline.connections) {
      if (connection.target !== id || found.has(connection.source)) continue;
      found.add(connection.source);
      pending.push(connection.source);
    }
  }
  return found;
}

export function createFlowPlan(pipeline: Pipeline, registry: NodeRegistry): FlowPlan {
  const order = topologicalOrder(pipeline);
  const nodes = new Map<string, PlannedNode>();
  for (const node of pipeline.nodes) {
    const definition = registry.get(node.type);
    if (!definition) throw new Error(`Unknown node type: ${node.type}`);
    const settings = settingsOf(definition, node);
    const outgoing = new Map<string, Connection[]>();
    for (const connection of pipeline.connections) {
      if (connection.source !== node.id) continue;
      outgoing.set(connection.sourcePort, [...(outgoing.get(connection.sourcePort) ?? []), connection]);
    }
    nodes.set(node.id, {
      node,
      definition,
      settings,
      key: nodeKey(definition.type, definition.version, settings),
      accepts: definition.hasInput ? definition.accepts(settings) : new Set(),
      outgoing,
      ending: false,
    });
  }
  const targetsOf = (planned: PlannedNode) =>
    [...planned.outgoing.values()].flat().map((connection) => nodes.get(connection.target));
  const isLast = (planned: PlannedNode | undefined) =>
    planned?.definition.delivers === true && targetsOf(planned).length === 0;
  for (const planned of nodes.values()) {
    const targets = targetsOf(planned);
    planned.ending =
      planned.definition.mode === "each" && (isLast(planned) || (targets.length > 0 && targets.every(isLast)));
  }
  const starts = pipeline.nodes.filter((node) => !nodes.get(node.id)?.definition.hasInput);
  const [files] = starts;
  if (!files || starts.length !== 1) throw new Error("A pipeline needs exactly one Files node.");
  const combining = order.filter((id) => nodes.get(id)?.definition.mode === "all");
  const deliveries = new Map<string, string[]>();
  for (const id of order) {
    if (!nodes.get(id)?.definition.delivers) continue;
    const before = ancestors(pipeline, id);
    deliveries.set(
      id,
      combining.filter((combiningId) => before.has(combiningId)),
    );
  }
  return { nodes, order, filesId: files.id, combining, deliveries };
}

interface RefSource {
  key: string;
  meta: ItemMeta;
  order: number[];
  rebuildMs: number;
}

function createRef(source: RefSource, produce: () => Promise<Item>): ItemRef {
  let pending: Promise<Item> | undefined;
  return {
    ...source,
    get: () => {
      pending ??= produce();
      return pending;
    },
    release: () => {
      pending = undefined;
    },
  };
}

function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : "The item could not be processed.";
}

function sumSizes(metas: ItemMeta[]) {
  let total = 0;
  for (const meta of metas) {
    if (meta.size === undefined) return undefined;
    total += meta.size;
  }
  return total;
}

/** Settles with the promise, whether it resolves or rejects. */
function settled(promise: Promise<unknown>): Promise<void> {
  return promise.then(
    () => undefined,
    () => undefined,
  );
}

/** What the engine knows about one result of a node, wherever its item comes from. */
interface Described {
  port: string;
  key: string;
  meta: ItemMeta;
  rebuildMs: number;
  /** The item the node made, or the index of the combining node's input it passed on. */
  item?: Item;
  input?: number;
}

/** One run of a node. */
interface Step {
  entry: string;
  run: (context: NodeContext) => Promise<NodeResult[]>;
  source?: number;
  bytesIn?: number;
  /** The node ran to rebuild a result the step cache does not hold. */
  recomputed: boolean;
  /** Rough time to make the results again from the nearest stored result. */
  rebuildMs: number;
  /** The item given to a per-item node. */
  given?: { key: string; item: Item; rebuildMs: number };
  /** The items given to a combining node. */
  inputs?: SpilledEntry[];
}

function isPassed(result: NodeResult): result is Extract<NodeResult, { input: number }> {
  return "input" in result;
}

function reusesPayload(item: Item, step: Step) {
  return step.given !== undefined && item.payload !== undefined && item.payload === step.given.item.payload;
}

function describe(results: (NodeOutput | PassedInput)[], step: Step) {
  return results.map((result, index): Described => {
    if (isPassed(result)) {
      const passed = step.inputs?.[result.input];
      if (!passed) throw new Error("Only combining nodes can pass their inputs on.");
      return { port: result.port, key: passed.key, meta: passed.meta, rebuildMs: 0, input: result.input };
    }
    const { item, port } = result;
    const { given } = step;
    // An item that leaves as it came keeps its key, so later nodes find what they made of it.
    const unchanged =
      given !== undefined &&
      reusesPayload(item, step) &&
      (item.meta === given.item.meta || stableStringify(item.meta) === stableStringify(given.item.meta));
    return {
      port,
      key: unchanged ? given.key : outputKey(step.entry, index),
      meta: item.meta,
      rebuildMs: reusesPayload(item, step) ? (given?.rebuildMs ?? 0) : step.rebuildMs,
      item,
    };
  });
}

/** What a step did besides returning items. */
interface StepLog {
  writes: Made["writes"];
  warnings: NodeWarning[];
  waitedMs: number;
}

/**
 * Services for one step. What Output saves is tagged with the source the item came from, and
 * waits until every branch before this one in the walk has written its files.
 */
function servicesFor(walk: Walk, source: number | undefined, log: StepLog): EngineServices {
  const { branch, flow, overlap } = walk;
  const waited = (ms: number) => {
    log.waitedMs += Math.max(0, ms);
  };
  const services =
    branch && overlap ? overlap.services(walk.services, { handedOver: branch.handedOver, waited }) : walk.services;
  const { output } = services;
  if (!output) return services;
  const before = branch?.before ?? flow.turn;
  return {
    ...services,
    output: {
      write: async (nodeId, name, bytes) => {
        const ready = performance.now();
        await before;
        waited(performance.now() - ready);
        await output.write(nodeId, name, bytes, source);
        log.writes.push({ name, bytes });
      },
    },
  };
}

function contextFor(walk: Walk, nodeId: string, source: number | undefined, log: StepLog): NodeContext {
  return {
    nodeId,
    signal: walk.signal,
    services: servicesFor(walk, source, log),
    warn: (warning) => {
      log.warnings.push(warning);
      walk.emit({ type: "node-warning", nodeId, source, warning });
    },
    record: (record) => walk.emit({ type: "node-record", nodeId, source, record }),
  };
}

/** The source index of an item, from its order. Items after combining nodes have none. */
function sourceOf(order: number[]) {
  return order[0] !== undefined && order[0] < COMBINING_ORDER ? order[0] : undefined;
}

/** Rough time to make a node's results again: the node, a decode it needs, and what came before. */
function rebuildCost({ definition, settings }: PlannedNode, { meta, rebuildMs }: ItemRef) {
  const encoded = meta.size !== undefined;
  const cost = definition.cost?.(settings, meta, { encoded });
  if (!cost) return rebuildMs;
  const decodes = cost.needsPixels && encoded && meta.kind === "image";
  const decodeMs = decodes ? DECODE_MS_PER_MEGAPIXEL[meta.format as ImageFormat] * megapixels(meta) : 0;
  return rebuildMs + cost.ms + decodeMs;
}

/**
 * Puts a step's results in the step cache. The write goes on beside the walk; only a second write
 * waits for the first, so at most one holds its pixels in memory for longer than the walk does.
 */
async function storeStep(
  walk: Walk,
  planned: PlannedNode,
  step: Step,
  { outputs, warnings }: { outputs: Described[]; warnings: NodeWarning[] },
  cache: StepCache,
) {
  const { flow } = walk;
  const payloads: unknown[] = [];
  const record: StepCacheEntry = {
    nodeType: planned.definition.type,
    outputs: [],
    ...(warnings.length ? { warnings } : {}),
  };
  for (const output of outputs) {
    const { port, key, meta, item, input } = output;
    const reusesInput = input !== undefined || (item !== undefined && reusesPayload(item, step));
    let payload: unknown;
    if (item && !reusesInput) {
      const handler = walk.kinds?.[meta.kind];
      payload = handler ? handler.storable(item.payload) : item.payload;
    }
    // Without a size the item is raw pixels: large, and often quicker to make again than to read.
    const rebuild =
      payload !== undefined &&
      meta.size === undefined &&
      cache.keeps !== undefined &&
      !cache.keeps(payloadBytes(payload), step.rebuildMs);
    if (payload !== undefined && !rebuild) output.rebuildMs = 0;
    payloads.push(rebuild ? undefined : payload);
    record.outputs.push({
      port,
      key,
      meta,
      reusesInput,
      ...(input === undefined ? {} : { input }),
      ...(rebuild ? { rebuild } : {}),
    });
  }
  // The entry is already there, and a rebuilt result that is not stored adds nothing to it.
  if (step.recomputed && payloads.every((payload) => payload === undefined)) return;
  const previous = flow.storing;
  flow.storing = previous
    .then(() => cache.store(step.entry, record, payloads))
    .catch((reason: unknown) => {
      flow.failures.push(reason);
    });
  await previous;
}

async function runNode(walk: Walk, planned: PlannedNode, step: Step): Promise<Made | undefined> {
  const started = performance.now();
  const nodeId = planned.node.id;
  const { source, bytesIn } = step;
  const log: StepLog = { writes: [], warnings: [], waitedMs: 0 };
  const elapsed = () => Math.max(0, performance.now() - started - log.waitedMs);
  let outputs: Described[];
  const failed: FailedInput[] = [];
  try {
    const made: (NodeOutput | PassedInput)[] = [];
    for (const result of await step.run(contextFor(walk, nodeId, source, log))) {
      if ("failed" in result) failed.push(result);
      else made.push(result);
    }
    outputs = describe(made, step);
  } catch (reason) {
    walk.emit({
      type: "node-item",
      nodeId,
      source,
      status: "failed",
      bytesIn,
      ms: elapsed(),
      error: errorMessage(reason),
      code: failureCode(reason),
      fault: faultOf(reason),
    });
    return undefined;
  }
  for (const { failed: index, reason } of failed) {
    const input = step.inputs?.[index];
    walk.emit({
      type: "node-item",
      nodeId,
      source: input && sourceOf(input.order),
      status: "failed",
      ms: 0,
      error: errorMessage(reason),
      code: failureCode(reason),
      fault: faultOf(reason),
    });
  }
  walk.emit({
    type: "node-item",
    nodeId,
    source,
    status: "processed",
    bytesIn,
    bytesOut: sumSizes(outputs.map((output) => output.meta)),
    ms: elapsed(),
    ...(step.recomputed ? { recomputed: true } : {}),
  });
  // A cached step says nothing about the inputs it left out, so such a step runs again.
  if (planned.definition.cacheable && walk.cache && failed.length === 0)
    await storeStep(walk, planned, step, { outputs, warnings: log.warnings }, walk.cache);
  return { outputs, writes: log.writes, warnings: log.warnings };
}

/**
 * Starts the last steps of a branch, and returns once they are finished or run on another thread.
 */
async function startBranch(walk: Walk, limit: number, nodeId: string, ref: ItemRef) {
  const { flow } = walk;
  while (flow.branches.size >= limit) await Promise.race(flow.branches);
  const before = flow.turn;
  flow.started += 1;
  const place = flow.started;
  await new Promise<void>((goOn) => {
    const branch = visit({ ...walk, branch: { place, before, handedOver: goOn } }, nodeId, ref).catch(
      (reason: unknown) => {
        flow.failures.push(reason);
      },
    );
    flow.branches.add(branch);
    const finished = branch.then(() => {
      flow.branches.delete(branch);
      goOn();
    });
    flow.turn = Promise.all([before, finished]).then(() => undefined);
  });
}

async function forward(walk: Walk, planned: PlannedNode, port: string, ref: ItemRef) {
  for (const connection of planned.outgoing.get(port) ?? []) {
    if (walk.signal.aborted) return;
    walk.emit({
      type: "connection-item",
      connectionId: connection.id,
      format: ref.meta.format,
      bytes: ref.meta.size,
      sourceBytes: ref.meta.source.size,
    });
    const overlaps = !walk.branch && walk.plan.nodes.get(connection.target)?.ending;
    if (walk.overlap && overlaps) await startBranch(walk, walk.overlap.limit, connection.target, ref);
    else await visit(walk, connection.target, ref);
  }
}

interface PortRef {
  port: string;
  ref: ItemRef;
}

async function forwardOutputs(walk: Walk, planned: PlannedNode, refs: PortRef[], status: "processed" | "cached") {
  for (const { port, ref } of refs) {
    if (walk.observe) await walk.observe(planned.node.id, port, await ref.get(), status);
    await forward(walk, planned, port, ref);
    ref.release();
  }
}

function processedRefs(outputs: Described[], order: number[], passed?: (index: number) => ItemRef): PortRef[] {
  return outputs.map(({ port, key, meta, rebuildMs, item, input }, index) => ({
    port,
    ref:
      input !== undefined && passed
        ? passed(input)
        : createRef({ key, meta, order: [...order, index], rebuildMs }, async () => item as Item),
  }));
}

function cachedRefs(
  walk: Walk,
  step: Pick<Step, "entry" | "rebuildMs">,
  cached: StepCacheEntry,
  order: number[],
  input: ItemRef | undefined,
  recompute: () => Promise<Made | undefined>,
  passed?: (index: number) => ItemRef,
): PortRef[] {
  let recomputed: Promise<Made | undefined> | undefined;
  return cached.outputs.map((output, index) => {
    const { port, key, meta } = output;
    if (output.input !== undefined && passed) return { port, ref: passed(output.input) };
    let rebuildMs = output.rebuild ? step.rebuildMs : 0;
    if (output.reusesInput && input) ({ rebuildMs } = input);
    const produce = async () => {
      if (output.reusesInput && input) {
        const source = await input.get();
        return { meta, payload: source.payload };
      }
      const payload = output.rebuild ? undefined : await walk.cache?.load(step.entry, index);
      if (payload !== undefined) return { meta, payload };
      recomputed ??= recompute();
      const made = await recomputed;
      const item = made?.outputs[index]?.item;
      if (!item) throw new Error("An earlier step could not be rebuilt.");
      return item;
    };
    return { port, ref: createRef({ key, meta, order: [...order, index], rebuildMs }, produce) };
  });
}

/** A finished delivery without the pixels, which the items it came from may still hold. */
function withoutPixels(walk: Walk, made: Made | undefined): Made | undefined {
  if (!made) return undefined;
  const outputs = made.outputs.map((output) => {
    const handler = walk.kinds?.[output.meta.kind];
    if (!output.item || !handler) return output;
    return { ...output, item: { meta: output.item.meta, payload: handler.storable(output.item.payload) } };
  });
  return { ...made, outputs };
}

/** Delivers an item once more from what an earlier path to a delivering node made of it. */
async function deliverAgain(walk: Walk, planned: PlannedNode, made: Made, ref: ItemRef, entry: string) {
  const again = await runNode(walk, planned, {
    entry,
    source: sourceOf(ref.order),
    bytesIn: ref.meta.size,
    recomputed: false,
    rebuildMs: ref.rebuildMs,
    run: async (context) => {
      for (const { name, bytes } of made.writes) {
        await context.services.output?.write(context.nodeId, name, bytes);
      }
      for (const warning of made.warnings) context.warn(warning);
      return made.outputs.flatMap(({ port, item }) => (item ? [{ port, item }] : []));
    },
  });
  if (again) await forwardOutputs(walk, planned, processedRefs(made.outputs, ref.order), "processed");
}

async function visit(walk: Walk, nodeId: string, ref: ItemRef): Promise<void> {
  if (walk.signal.aborted) return;
  const planned = walk.plan.nodes.get(nodeId);
  if (!planned) return;
  const { branch, flow } = walk;
  const { definition, settings } = planned;
  const source = sourceOf(ref.order);
  if (!planned.accepts.has(itemType(ref.meta.kind, ref.meta.format))) {
    walk.emit({ type: "node-item", nodeId, source, status: "skipped", ms: 0 });
    return;
  }
  if (definition.mode === "all") {
    flow.arrivals += 1;
    const id = `${flow.origin}-${String(flow.arrivals).padStart(6, "0")}`;
    await walk.spill.put(nodeId, { id, key: ref.key, order: ref.order }, await ref.get());
    return;
  }

  const entry = entryKey(planned.key, [ref.key]);
  // The settings of a delivering node say where files go, not what they hold.
  const deliveryKey = entryKey(definition.type, [ref.key]);
  const place = branch?.place ?? flow.started;
  if (definition.delivers) {
    const earlier = flow.made.get(deliveryKey);
    // A later branch can get here first, but it waits for this one before it writes its files.
    if (earlier && earlier.place <= place) {
      branch?.handedOver();
      const made = await earlier.delivery;
      if (made) {
        await deliverAgain(walk, planned, made, ref, entry);
        return;
      }
    }
  }

  const rebuildMs = walk.cache?.keeps ? rebuildCost(planned, ref) : 0;
  const execute = async (recomputed: boolean) => {
    let item: Item;
    try {
      item = await ref.get();
    } catch (reason) {
      walk.emit({
        type: "node-item",
        nodeId,
        source,
        status: "failed",
        ms: 0,
        error: errorMessage(reason),
        code: failureCode(reason),
        fault: faultOf(reason),
      });
      return undefined;
    }
    return runNode(walk, planned, {
      entry,
      source,
      bytesIn: item.meta.size,
      recomputed,
      rebuildMs,
      given: { key: ref.key, item, rebuildMs: ref.rebuildMs },
      run: (context) => definition.run({ mode: "each", item }, settings, context),
    });
  };

  const cache = definition.cacheable ? walk.cache : undefined;
  const same = cache && flow.running.get(entry);
  if (same) {
    // The same step on the same item is still running or being stored: use its result.
    branch?.handedOver();
    await same;
  }
  const cached = await cache?.lookup(entry);
  if (cached) {
    walk.emit({
      type: "node-item",
      nodeId,
      source,
      status: "cached",
      bytesIn: ref.meta.size,
      bytesOut: sumSizes(cached.outputs.map((output) => output.meta)),
      ms: 0,
    });
    for (const warning of cached.warnings ?? []) walk.emit({ type: "node-warning", nodeId, source, warning });
    const refs = cachedRefs(walk, { entry, rebuildMs }, cached, ref.order, ref, () => execute(true));
    await forwardOutputs(walk, planned, refs, "cached");
    return;
  }

  const running = execute(false);
  if (cache) flow.running.set(entry, settled(running.then(() => flow.storing)));
  if (definition.delivers) {
    const delivery = running.then(
      (made) => withoutPixels(walk, made),
      () => undefined,
    );
    flow.made.set(deliveryKey, { place, delivery });
  }
  const made = await running;
  if (made) await forwardOutputs(walk, planned, processedRefs(made.outputs, ref.order), "processed");
}

/** Runs one flow, and ends once its branches and step cache writes have ended too. */
async function runFlow(deps: FlowDeps, origin: string, work: (walk: Walk) => Promise<void>) {
  const flow: FlowState = {
    origin,
    arrivals: 0,
    started: 0,
    made: new Map(),
    running: new Map(),
    branches: new Set(),
    turn: Promise.resolve(),
    storing: Promise.resolve(),
    failures: [],
  };
  try {
    await work({ ...deps, flow });
  } finally {
    await Promise.all(flow.branches);
    await flow.storing;
  }
  if (flow.failures.length > 0) throw flow.failures[0];
}

export async function flowSource(deps: FlowDeps, source: SourceItem, load: () => Promise<Item>) {
  const files = deps.plan.nodes.get(deps.plan.filesId) as PlannedNode;
  deps.emit({
    type: "node-item",
    nodeId: files.node.id,
    source: source.index,
    status: "processed",
    bytesOut: source.meta.size,
    ms: 0,
  });
  const ref = createRef({ key: source.key, meta: source.meta, order: [source.index], rebuildMs: 0 }, load);
  await runFlow(deps, `source-${source.index}`, async (walk) => {
    for (const [port] of files.outgoing) await forward(walk, files, port, ref);
  });
  ref.release();
}

export async function flowCombining(deps: FlowDeps, nodeId: string) {
  const planned = deps.plan.nodes.get(nodeId);
  if (!planned || deps.signal.aborted) return;
  const entries = await deps.spill.list(nodeId);
  if (entries.length === 0) return;
  const entry = entryKey(
    planned.key,
    entries.map(({ key }) => key),
  );
  const place = deps.plan.combining.indexOf(nodeId);
  const order = [COMBINING_ORDER + place];
  // A passed input keeps its key and order, so it reuses later step caches and its source.
  const passed = (index: number) => {
    const waiting = entries[index];
    if (!waiting) throw new RangeError(`Combining node ${nodeId} passed an input it was not given.`);
    const { id, key, meta } = waiting;
    return createRef({ key, meta, order: waiting.order, rebuildMs: 0 }, () => deps.spill.load(nodeId, id));
  };

  await runFlow(deps, `combining-${place}`, async (walk) => {
    const execute = (recomputed: boolean) => {
      async function* items() {
        for (const { id } of entries) yield await deps.spill.load(nodeId, id);
      }
      return runNode(walk, planned, {
        entry,
        recomputed,
        // Every waiting item would have to be read again, so the results are always stored.
        rebuildMs: Number.POSITIVE_INFINITY,
        inputs: entries,
        run: (context) =>
          planned.definition.run({ mode: "all", items: items(), count: entries.length }, planned.settings, context),
      });
    };

    const cached = planned.definition.cacheable ? await deps.cache?.lookup(entry) : undefined;
    let refs: PortRef[];
    if (cached) {
      deps.emit({ type: "node-item", nodeId, status: "cached", ms: 0 });
      for (const warning of cached.warnings ?? []) deps.emit({ type: "node-warning", nodeId, warning });
      const step = { entry, rebuildMs: 0 };
      refs = cachedRefs(walk, step, cached, order, undefined, () => execute(true), passed);
    } else {
      const made = await execute(false);
      if (!made) return;
      refs = processedRefs(made.outputs, order, passed);
    }
    for (const ref of refs) {
      await forwardOutputs(walk, planned, [ref], cached ? "cached" : "processed");
      // Items after this one are others, so what was made of it is not needed again.
      walk.flow.made.clear();
      walk.flow.running.clear();
    }
  });
}
