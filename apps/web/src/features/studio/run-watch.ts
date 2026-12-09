/**
 * What the canvas shows of a run, per connection and per node: whether items are passing along a
 * connection and how fast, and each node's progress, counts and share of the run time. Each
 * connection and node keeps its object while it does not change, so a component that subscribes
 * to one id re-renders only when that one changes. Plain TypeScript.
 */
import type { RunSnapshot } from "#/features/runs/run-stats";
import { nodeProgress, timeShares } from "#/features/runs/run-stats";
import { FLOW_QUIET_MS, FLOW_TICK_MS } from "#/features/studio/constants";

export interface ConnectionFlow {
  /** Items passed along it in the last moment of a running run. */
  active: boolean;
  /** Items per second over the last few items. */
  rate: number;
  items: number;
}

export interface NodeActivity {
  running: boolean;
  /** From 0 to 1. */
  progress: number;
  done: number;
  skipped: number;
  failed: number;
  /** The node's part of the time all nodes took, once the run is over. */
  share: number | null;
}

interface RunSource {
  getState: () => { running: boolean; stats: RunSnapshot };
  subscribe: (listener: () => void) => () => void;
}

const QUIET: ConnectionFlow = { active: false, rate: 0, items: 0 };
const IDLE: NodeActivity = {
  running: false,
  progress: 0,
  done: 0,
  skipped: 0,
  failed: 0,
  share: null,
};

function same<T extends object>(a: T | undefined, b: T): a is T {
  if (!a) return false;
  return (Object.keys(b) as (keyof T)[]).every((key) => Object.is(a[key], b[key]));
}

/** Items per second, short. */
export function formatRate(rate: number) {
  return `${rate >= 10 ? Math.round(rate) : rate.toFixed(1)}/s`;
}

/** How a connection's dots move: seconds to cross it and how many travel at once. */
export function flowDots(rate: number) {
  const seconds = Math.min(3, Math.max(0.8, 3 / Math.sqrt(Math.max(rate, 0.01))));
  const count = Math.min(4, Math.max(1, Math.round(Math.log2(Math.max(rate, 1)))));
  return { seconds: Math.round(seconds * 100) / 100, count };
}

export function createRunWatch(
  runs: RunSource,
  {
    now = () => performance.now(),
    quietMs = FLOW_QUIET_MS,
    tickMs = FLOW_TICK_MS,
  }: { now?: () => number; quietMs?: number; tickMs?: number } = {},
) {
  const listeners = new Set<() => void>();
  let connections = new Map<string, ConnectionFlow>();
  let nodes = new Map<string, NodeActivity>();
  /** When each connection last carried a new item. */
  let lastItem = new Map<string, { items: number; at: number }>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let lastStats: RunSnapshot | undefined;

  const update = () => {
    const { running, stats } = runs.getState();
    if (stats.status === "running" && lastStats?.status !== "running") lastItem = new Map();
    lastStats = stats;
    const live = running || stats.status === "running";
    const at = now();
    let changed = false;
    let anyActive = false;

    const nextConnections = new Map<string, ConnectionFlow>();
    for (const [id, connection] of Object.entries(stats.connections)) {
      const seen = lastItem.get(id);
      if (!seen || seen.items !== connection.items) lastItem.set(id, { items: connection.items, at });
      const since = at - (lastItem.get(id)?.at ?? at);
      const flow = {
        active: live && since < quietMs,
        rate: connection.rate,
        items: connection.items,
      };
      anyActive ||= flow.active;
      const previous = connections.get(id);
      nextConnections.set(id, same(previous, flow) ? previous : flow);
      if (nextConnections.get(id) !== previous) changed = true;
    }
    if (nextConnections.size !== connections.size) changed = true;
    connections = nextConnections;

    const shares = live ? null : timeShares(stats);
    const nextNodes = new Map<string, NodeActivity>();
    for (const [id, node] of Object.entries(stats.nodes)) {
      const activity = {
        running: live,
        progress: nodeProgress(stats, id),
        done: node.processed + node.cached,
        skipped: node.skipped,
        failed: node.failed,
        share: shares ? (shares[id] ?? 0) : null,
      };
      const previous = nodes.get(id);
      nextNodes.set(id, same(previous, activity) ? previous : activity);
      if (nextNodes.get(id) !== previous) changed = true;
    }
    if (nextNodes.size !== nodes.size) changed = true;
    nodes = nextNodes;

    // While items flow, a timer notices connections that went quiet without a new event.
    if (anyActive && timer === undefined) timer = setInterval(update, tickMs);
    if (!anyActive && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
    if (changed) for (const listener of listeners) listener();
  };

  const start = () => {
    if (unsubscribe) return;
    unsubscribe = runs.subscribe(update);
    update();
  };
  start();

  return {
    connection: (id: string) => connections.get(id) ?? QUIET,
    node: (id: string) => nodes.get(id) ?? IDLE,
    subscribe(listener: () => void) {
      start();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      clearInterval(timer);
      timer = undefined;
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}

export type RunWatch = ReturnType<typeof createRunWatch>;
