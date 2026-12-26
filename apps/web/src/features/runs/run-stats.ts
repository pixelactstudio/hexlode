/**
 * Aggregates engine events into the numbers the interface shows: per node, per connection and per
 * source file. Plain TypeScript; components subscribe and read snapshots.
 */
import type { Delivery, NodeRecord, RunEvent, RunStatus } from "@hexlode/core/engine";
import type { ItemFormat } from "@hexlode/format";
import {
  MAX_MESSAGES_PER_SOURCE,
  MAX_RECORDS_PER_NODE,
  MAX_RUN_WARNINGS,
  RATE_WINDOW_ITEMS,
  STATS_PUBLISH_MS,
} from "#/features/runs/constants";

export interface NodeStats {
  processed: number;
  cached: number;
  skipped: number;
  failed: number;
  bytesIn: number;
  bytesOut: number;
  ms: number;
  warnings: number;
}

export interface ConnectionStats {
  items: number;
  formats: ItemFormat[];
  bytes: number;
  sourceBytes: number;
  /** Items per second over the last few items; 0 until two items have passed. */
  rate: number;
}

export interface SourceRow {
  /** Pending until the item reaches Output, fails, or finishes without reaching Output. */
  status: "pending" | "done" | "skipped" | "failed";
  /** Bytes saved by every Output node the item reached. */
  outputBytes?: number;
  /** Bytes saved per Output node, once the item reaches one. */
  outputs?: Record<string, number>;
  /** Per Output node, the places in its delivery's file list of the files made from this item. */
  files?: Record<string, number[]>;
  error?: string;
  warnings: string[];
}

export interface RunSnapshot {
  status: "idle" | "running" | RunStatus;
  itemCount: number;
  finishedItems: number;
  ms: number;
  nodes: Record<string, NodeStats>;
  connections: Record<string, ConnectionStats>;
  /** Rows by source key, so a row stays with its file when the list of files changes. */
  sources: Record<string, SourceRow>;
  records: Record<string, (NodeRecord & { source?: number })[]>;
  deliveries: Record<string, Delivery>;
  warningCodes: string[];
  /** Each different kind of failed item, for counting failures. */
  failureCodes: string[];
  /** Each different warning once, for the tool pages. */
  warningMessages: string[];
  failureMessages: string[];
}

const emptyNode = (): NodeStats => ({
  processed: 0,
  cached: 0,
  skipped: 0,
  failed: 0,
  bytesIn: 0,
  bytesOut: 0,
  ms: 0,
  warnings: 0,
});

function emptySnapshot(): RunSnapshot {
  return {
    status: "idle",
    itemCount: 0,
    finishedItems: 0,
    ms: 0,
    nodes: {},
    connections: {},
    sources: {},
    records: {},
    deliveries: {},
    warningCodes: [],
    failureCodes: [],
    warningMessages: [],
    failureMessages: [],
  };
}

/** Runs `flush` soon, at most once per frame. Returns a function that cancels it. */
export type Scheduler = (flush: () => void) => () => void;

/**
 * The next animation frame, or a timer when frames stop (a hidden tab) or do not exist (a
 * worker or Node), whichever comes first.
 */
export const nextFrame: Scheduler = (flush) => {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    cancel();
    flush();
  };
  const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(once) : null;
  const timer = setTimeout(once, STATS_PUBLISH_MS);
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  return () => {
    done = true;
    cancel();
  };
};

type Changed = {
  nodes: Set<string>;
  connections: Set<string>;
  sources: Set<string>;
  records: Set<string>;
  deliveries: boolean;
  lists: boolean;
};

const noChanges = (): Changed => ({
  nodes: new Set(),
  connections: new Set(),
  sources: new Set(),
  records: new Set(),
  deliveries: false,
  lists: false,
});

/** A copy of `published` with the changed entries of `live` copied in. */
function patch<K extends string | number, V>(
  published: Record<K, V>,
  live: Record<K, V>,
  changed: Set<K>,
  copy: (value: V) => V,
) {
  if (changed.size === 0) return published;
  const next = { ...published };
  for (const key of changed) next[key] = copy(live[key]);
  return next;
}

const copySource = (row: SourceRow): SourceRow => {
  const copy: SourceRow = { ...row, warnings: [...row.warnings] };
  if (row.outputs) copy.outputs = { ...row.outputs };
  if (row.files) {
    copy.files = Object.fromEntries(Object.entries(row.files).map(([id, list]) => [id, [...list]]));
  }
  return copy;
};
const copyConnection = (stats: ConnectionStats): ConnectionStats => ({
  ...stats,
  formats: [...stats.formats],
});

export function createRunStats(
  options: {
    outputNodeId?: string;
    schedule?: Scheduler;
    /** Milliseconds from any fixed point, for item rates. */
    now?: () => number;
  } = {},
) {
  const schedule = options.schedule ?? nextFrame;
  const now = options.now ?? (() => performance.now());
  let outputNodes = new Set(options.outputNodeId ? [options.outputNodeId] : []);
  /** When the last few items passed along each connection, oldest first. */
  let arrivals = new Map<string, number[]>();
  let state = emptySnapshot();
  let published: RunSnapshot = emptySnapshot();
  /** The whole state was replaced, so every part of the snapshot is new. */
  let replaced = false;
  let changed = noChanges();
  let dirty = false;
  let cancelPublish: (() => void) | null = null;
  let sourceKeys: readonly string[] = [];
  const listeners = new Set<() => void>();

  const node = (id: string) => {
    changed.nodes.add(id);
    state.nodes[id] ??= emptyNode();
    return state.nodes[id];
  };
  const source = (index: number) => {
    const key = sourceKeys[index] ?? String(index);
    changed.sources.add(key);
    state.sources[key] ??= { status: "pending", warnings: [] };
    return state.sources[key];
  };

  const publish = () => {
    cancelPublish?.();
    cancelPublish = null;
    for (const listener of listeners) listener();
  };

  const changedNow = () => {
    dirty = true;
    cancelPublish ??= schedule(() => {
      cancelPublish = null;
      publish();
    });
  };

  const apply = (event: RunEvent) => {
    switch (event.type) {
      case "run-started":
        state = { ...emptySnapshot(), status: "running", itemCount: event.itemCount };
        arrivals = new Map();
        replaced = true;
        break;
      case "node-item": {
        const stats = node(event.nodeId);
        stats.ms += event.ms;
        if (event.recomputed) break;
        stats[event.status] += 1;
        stats.bytesIn += event.bytesIn ?? 0;
        stats.bytesOut += event.bytesOut ?? 0;
        if (event.code && !state.failureCodes.includes(event.code)) {
          state.failureCodes.push(event.code);
          changed.lists = true;
        }
        if (event.source === undefined) break;
        if (event.status === "failed") {
          const row = source(event.source);
          row.status = "failed";
          row.error ??= event.error;
          if (state.failureMessages.length < 50 && event.error) {
            state.failureMessages.push(event.error);
            changed.lists = true;
          }
        }
        if (outputNodes.has(event.nodeId)) {
          const row = source(event.source);
          if (event.status === "skipped" && row.status === "pending") row.status = "skipped";
          if (event.status === "processed" || event.status === "cached") {
            const bytes = event.bytesOut ?? 0;
            row.outputBytes = (row.outputBytes ?? 0) + bytes;
            row.outputs ??= {};
            row.outputs[event.nodeId] = (row.outputs[event.nodeId] ?? 0) + bytes;
            if (row.status !== "failed") row.status = "done";
          }
        }
        break;
      }
      case "connection-item": {
        changed.connections.add(event.connectionId);
        state.connections[event.connectionId] ??= {
          items: 0,
          formats: [],
          bytes: 0,
          sourceBytes: 0,
          rate: 0,
        };
        const stats = state.connections[event.connectionId];
        stats.items += 1;
        const times = arrivals.get(event.connectionId) ?? [];
        times.push(now());
        if (times.length > RATE_WINDOW_ITEMS) times.shift();
        arrivals.set(event.connectionId, times);
        if (times.length > 1) {
          const span = Math.max(1, (times.at(-1) as number) - times[0]);
          stats.rate = ((times.length - 1) * 1000) / span;
        }
        if (!stats.formats.includes(event.format)) stats.formats.push(event.format);
        if (event.bytes !== undefined) {
          stats.bytes += event.bytes;
          stats.sourceBytes += event.sourceBytes ?? 0;
        }
        break;
      }
      case "node-record": {
        state.records[event.nodeId] ??= [];
        const list = state.records[event.nodeId];
        if (list.length < MAX_RECORDS_PER_NODE) {
          list.push({ ...event.record, source: event.source });
          changed.records.add(event.nodeId);
        }
        break;
      }
      case "node-warning": {
        node(event.nodeId).warnings += 1;
        if (!state.warningCodes.includes(event.warning.code)) {
          state.warningCodes.push(event.warning.code);
          changed.lists = true;
        }
        const { message } = event.warning;
        if (state.warningMessages.length < MAX_RUN_WARNINGS && !state.warningMessages.includes(message)) {
          state.warningMessages.push(message);
          changed.lists = true;
        }
        if (event.source !== undefined) {
          const row = source(event.source);
          if (row.warnings.length < MAX_MESSAGES_PER_SOURCE) row.warnings.push(event.warning.message);
        }
        break;
      }
      case "item-finished": {
        state.finishedItems += 1;
        const row = source(event.index);
        if (row.status === "pending") row.status = "skipped";
        break;
      }
      case "delivery-ready":
        state.deliveries[event.nodeId] = event.delivery;
        changed.deliveries = true;
        event.delivery.files.forEach((file, place) => {
          if (file.source === undefined) return;
          const row = source(file.source);
          row.files ??= {};
          row.files[event.nodeId] ??= [];
          row.files[event.nodeId].push(place);
        });
        break;
      case "run-finished":
        state.status = event.status;
        state.ms = event.ms;
        break;
    }
    changedNow();
  };

  return {
    apply,
    /** The key of each source item of the next run, by index. Rows are kept by these keys. */
    setSourceKeys(keys: readonly string[]) {
      sourceKeys = keys;
    },
    /** The Output nodes of the next run, whose items count as done for their source. */
    setOutputNodes(ids: Iterable<string>) {
      outputNodes = new Set(ids);
    },
    reset() {
      state = emptySnapshot();
      replaced = true;
      dirty = true;
      publish();
    },
    /** Tells subscribers now about changes still waiting for the next frame. */
    flush() {
      if (cancelPublish) publish();
    },
    /**
     * A new object after each change, so React can compare by reference. Parts that did not
     * change keep their objects, and the snapshot is built only when asked for.
     */
    snapshot(): RunSnapshot {
      if (!dirty) return published;
      const { nodes, connections, sources, records, deliveries, warningMessages, failureMessages } = state;
      const { warningCodes, failureCodes } = state;
      if (replaced) {
        published = {
          ...state,
          nodes: Object.fromEntries(Object.entries(nodes).map(([id, stats]) => [id, { ...stats }])),
          connections: Object.fromEntries(
            Object.entries(connections).map(([id, stats]) => [id, copyConnection(stats)]),
          ),
          sources: Object.fromEntries(Object.entries(sources).map(([index, row]) => [index, copySource(row)])),
          records: Object.fromEntries(Object.entries(records).map(([id, list]) => [id, [...list]])),
          deliveries: { ...deliveries },
          warningCodes: [...warningCodes],
          failureCodes: [...failureCodes],
          warningMessages: [...warningMessages],
          failureMessages: [...failureMessages],
        };
      } else {
        published = {
          ...state,
          nodes: patch(published.nodes, nodes, changed.nodes, (stats) => ({ ...stats })),
          connections: patch(published.connections, connections, changed.connections, copyConnection),
          sources: patch(published.sources, sources, changed.sources, copySource),
          records: patch(published.records, records, changed.records, (list) => [...list]),
          deliveries: changed.deliveries ? { ...deliveries } : published.deliveries,
          warningCodes: changed.lists ? [...warningCodes] : published.warningCodes,
          failureCodes: changed.lists ? [...failureCodes] : published.failureCodes,
          warningMessages: changed.lists ? [...warningMessages] : published.warningMessages,
          failureMessages: changed.lists ? [...failureMessages] : published.failureMessages,
        };
      }
      replaced = false;
      changed = noChanges();
      dirty = false;
      return published;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type RunStats = ReturnType<typeof createRunStats>;

const shareCache = new WeakMap<Record<string, NodeStats>, Record<string, number>>();

/**
 * Each node's part of the time all nodes took, from 0 to 1, so the slow step stands out. The
 * same nodes object gives the same result object.
 */
export function timeShares(snapshot: RunSnapshot): Record<string, number> {
  const cached = shareCache.get(snapshot.nodes);
  if (cached) return cached;
  const entries = Object.entries(snapshot.nodes);
  const total = entries.reduce((sum, [, stats]) => sum + stats.ms, 0);
  const shares = Object.fromEntries(entries.map(([id, stats]) => [id, total > 0 ? stats.ms / total : 0]));
  shareCache.set(snapshot.nodes, shares);
  return shares;
}

/**
 * How far a node is, from 0 to 1: the items it settled (done, cached, skipped or failed) against
 * those plus the sources still running, as nobody knows ahead how many items reach a node.
 */
export function nodeProgress(snapshot: RunSnapshot, nodeId: string) {
  const stats = snapshot.nodes[nodeId];
  const settled = stats ? stats.processed + stats.cached + stats.skipped + stats.failed : 0;
  if (settled === 0) return 0;
  if (snapshot.status !== "running") return 1;
  const remaining = Math.max(0, snapshot.itemCount - snapshot.finishedItems);
  return settled / (settled + remaining);
}
