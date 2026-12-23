import type { Delivery, Item, ItemMeta, OutputSink } from "./types.ts";

/** Holds items waiting at a node that combines items, until every upstream item has arrived. */
export interface SpillStore {
  put: (nodeId: string, waiting: Omit<SpilledEntry, "meta">, item: Item) => Promise<void>;
  /** Spilled entries for a node, in pipeline order (source index, then output index), then by ID. */
  list: (nodeId: string) => Promise<SpilledEntry[]>;
  load: (nodeId: string, id: string) => Promise<Item>;
}

export interface SpilledEntry {
  /** Names this arrival. The same item can arrive by several paths, each time with the same key. */
  id: string;
  key: string;
  order: number[];
  meta: ItemMeta;
}

/** Saves items reaching Output nodes and turns them into a delivery. */
export interface OutputStore extends OutputSink {
  deliver: (nodeId: string) => Promise<Delivery>;
}

/** Compares two places in the walk, such as items' orders, step by step. */
export function compareOrder(a: number[], b: number[]) {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? -1) - (b[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** The order in which a combining node receives its waiting items. */
export function compareWaiting(a: SpilledEntry, b: SpilledEntry) {
  return compareOrder(a.order, b.order) || (a.id < b.id ? -1 : 1);
}

export function createMemorySpillStore(): SpillStore {
  const spilled = new Map<string, Map<string, { key: string; order: number[]; item: Item }>>();
  return {
    async put(nodeId, { id, key, order }, item) {
      const entries = spilled.get(nodeId) ?? new Map();
      entries.set(id, { key, order, item });
      spilled.set(nodeId, entries);
    },
    async list(nodeId) {
      return [...(spilled.get(nodeId)?.entries() ?? [])]
        .map(([id, { key, order, item }]) => ({ id, key, order, meta: item.meta }))
        .toSorted(compareWaiting);
    },
    async load(nodeId, id) {
      const entry = spilled.get(nodeId)?.get(id);
      if (!entry) throw new Error("The waiting item is missing.");
      return entry.item;
    },
  };
}
