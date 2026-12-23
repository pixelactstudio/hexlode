/**
 * Predicts the work of a run before it starts: how many items decode and encode, which skip, what
 * the step cache already holds, and roughly how long it takes on this device.
 */
import { createFlowPlan } from "./flow.ts";
import { itemType } from "@hexlode/format";
import { entryKey, outputKey, stableStringify } from "./keys.ts";
import type { StepCacheEntry } from "./step-cache.ts";
import type { ImageFormat, ItemMeta, NodeCost, NodeRegistry, Pipeline } from "./types.ts";
import { DECODE_MS_PER_MEGAPIXEL, megapixels, NO_COST } from "./cost.ts";

export interface EstimateOptions {
  pipeline: Pipeline;
  registry: NodeRegistry;
  sources: { key: string; meta: ItemMeta }[];
  workers: number;
  lookup?: (entryKey: string) => StepCacheEntry | undefined;
  /** Measured time divided by estimated time in earlier runs on this device. */
  speedFactor?: number;
}

export interface Estimate {
  items: number;
  decodes: number;
  encodes: number;
  skipped: number;
  cached: number;
  seconds: number;
  /** Entry keys of every node step the run would take. */
  entryKeys: string[];
}

interface State {
  key: string;
  meta: ItemMeta;
  weight: number;
  decoded: boolean;
  encoded: boolean;
}

/** A step that takes no time and predicts the same facts passes the item on, which keeps its key. */
function passesOn(cost: NodeCost, before: ItemMeta, after: ItemMeta) {
  if (cost.ms > 0 || cost.encodes > 0) return false;
  return before === after || stableStringify(before) === stableStringify(after);
}

export function estimateRun(options: EstimateOptions): Estimate {
  const plan = createFlowPlan(options.pipeline, options.registry);
  const totals = { decodes: 0, encodes: 0, skipped: 0, cached: 0, ms: 0 };
  const entryKeys: string[] = [];
  /** Items an Output node already wrote. It writes the same bytes again without encoding them. */
  const delivered = new Set<string>();

  const visit = (nodeId: string, state: State) => {
    const planned = plan.nodes.get(nodeId);
    if (!planned) return;
    if (!planned.accepts.has(itemType(state.meta.kind, state.meta.format))) {
      totals.skipped += state.weight;
      return;
    }
    const { definition, settings } = planned;
    if (definition.mode === "all") {
      passThrough(nodeId, state);
      return;
    }
    const entry = entryKey(planned.key, [state.key]);
    entryKeys.push(entry);
    const cached = definition.cacheable ? options.lookup?.(entry) : undefined;
    let outputs: { port: string; meta: ItemMeta; key: string }[];
    let next: Pick<State, "decoded" | "encoded">;
    if (cached) {
      totals.cached += state.weight;
      outputs = cached.outputs;
      next = { decoded: false, encoded: cached.outputs.every((o) => o.meta.size !== undefined) };
    } else {
      const delivery = entryKey(definition.type, [state.key]);
      // Part of an item, on one of several ports it may leave by, is not the item arriving again.
      const encodesHere = definition.delivers === true && !state.encoded && state.weight === 1;
      const again = encodesHere && delivered.has(delivery);
      if (encodesHere) delivered.add(delivery);
      const cost = (again ? undefined : definition.cost?.(settings, state.meta, { encoded: state.encoded })) ?? NO_COST;
      let decoded = state.decoded;
      if (cost.needsPixels && !decoded) {
        totals.decodes += state.weight;
        totals.ms += DECODE_MS_PER_MEGAPIXEL[state.meta.format as ImageFormat] * megapixels(state.meta) * state.weight;
        decoded = true;
      }
      totals.encodes += cost.encodes * state.weight;
      totals.ms += cost.ms * state.weight;
      const simulated = definition.simulate?.(settings, state.meta);
      const ports = definition.ports(settings);
      outputs = (simulated ?? ports.map((port) => ({ port: port.id, meta: state.meta, share: 1 / ports.length }))).map(
        (output, index) => ({
          ...output,
          key: !again && passesOn(cost, state.meta, output.meta) ? state.key : outputKey(entry, index),
        }),
      );
      const pixelOnly = outputs.some((output) => output.meta.size === undefined);
      const encodes = cost.encodes > 0;
      next = {
        decoded: pixelOnly || (decoded && !encodes),
        encoded: !pixelOnly && (state.encoded || encodes),
      };
      if (!simulated) {
        for (const output of outputs) {
          forward(nodeId, output.port, {
            ...state,
            ...next,
            key: output.key,
            weight: state.weight / outputs.length,
          });
        }
        return;
      }
    }
    for (const output of outputs) {
      forward(nodeId, output.port, {
        ...next,
        key: output.key,
        meta: output.meta,
        weight: state.weight,
      });
    }
  };

  /**
   * A combining node that passes items on by reference simulates where each item leaves. The item
   * keeps its key, and waited without its pixels. Other combining nodes end the estimate.
   */
  const passThrough = (nodeId: string, state: State) => {
    const planned = plan.nodes.get(nodeId);
    if (!planned) return;
    const { definition, settings } = planned;
    const passed = definition.simulate?.(settings, state.meta);
    if (!passed) return;
    const cost = definition.cost?.(settings, state.meta, { encoded: state.encoded });
    if (cost?.needsPixels && !state.decoded) {
      totals.decodes += state.weight;
      totals.ms += DECODE_MS_PER_MEGAPIXEL[state.meta.format as ImageFormat] * megapixels(state.meta) * state.weight;
    }
    totals.ms += (cost?.ms ?? 0) * state.weight;
    for (const output of passed) {
      forward(nodeId, output.port, { ...state, meta: output.meta, decoded: false });
    }
  };

  const forward = (nodeId: string, port: string, state: State) => {
    const planned = plan.nodes.get(nodeId);
    for (const connection of planned?.outgoing.get(port) ?? []) visit(connection.target, state);
  };

  for (const source of options.sources) {
    forward(plan.filesId, "out", {
      key: source.key,
      meta: source.meta,
      weight: 1,
      decoded: false,
      encoded: true,
    });
  }

  const workMs = totals.ms / Math.max(1, options.workers);
  return {
    items: options.sources.length,
    decodes: Math.round(totals.decodes),
    encodes: Math.round(totals.encodes),
    skipped: Math.round(totals.skipped),
    cached: Math.round(totals.cached),
    seconds: (workMs * (options.speedFactor ?? 1)) / 1000,
    entryKeys,
  };
}

const count = new Intl.NumberFormat("en");

/** "a few seconds", "roughly 12 minutes" */
export function describeDuration(seconds: number) {
  if (seconds < 20) return "a few seconds";
  if (seconds < 90) return `roughly ${Math.round(seconds / 10) * 10} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `roughly ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 6) / 10;
  return `roughly ${hours} hours`;
}

/** "about 2,000 encodes, roughly 12 minutes on this device" */
export function describeEstimate(estimate: Pick<Estimate, "encodes" | "seconds">) {
  const encodes =
    estimate.encodes === 0
      ? "no encodes"
      : `about ${count.format(estimate.encodes)} encode${estimate.encodes === 1 ? "" : "s"}`;
  return `${encodes}, ${describeDuration(estimate.seconds)} on this device`;
}
