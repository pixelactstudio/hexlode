/**
 * What the canvas shows for each node, worked out once and kept: a node's ports and summary per
 * settings object, and the same object for every node or connection that did not change, so
 * React Flow re-renders only the ones that did. Plain TypeScript.
 */
import type { NodeRegistry } from "@hexlode/core/engine";
import type { PipelineNode, Port } from "@hexlode/format";
import { summariseNode } from "#/features/studio/node-summary";

export interface NodeFacts {
  ports: Port[];
  /** One line saying what the settings do; empty when they are not valid. */
  summary: string;
}

const DEFAULT_PORTS: Port[] = [{ id: "out", label: "Output" }];

/** By settings object, then node type: settings are replaced, never changed in place. */
const factsCache = new WeakMap<object, Map<string, NodeFacts>>();

export function nodeFacts(registry: NodeRegistry, node: PipelineNode): NodeFacts {
  let byType = factsCache.get(node.settings);
  const cached = byType?.get(node.type);
  if (cached) return cached;
  const definition = registry.get(node.type);
  let facts: NodeFacts = { ports: DEFAULT_PORTS, summary: "" };
  try {
    if (definition) {
      const settings = definition.parseSettings(node.settings);
      facts = { ports: definition.ports(settings), summary: summariseNode(node.type, settings) };
    }
  } catch {
    // Invalid settings keep the default port and show no summary; the inspector explains them.
  }
  if (!byType) {
    byType = new Map();
    factsCache.set(node.settings, byType);
  }
  byType.set(node.type, facts);
  return facts;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

/** Equal plain objects to `depth` levels; anything deeper must be the same object. */
function similar(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || !isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => key in b && similar(a[key], b[key], depth - 1));
}

/**
 * Returns the items given, except that an item equal to the one with its id from the last call
 * is that earlier object. Items are compared two levels deep: `node.position.x` and
 * `node.data.label` by value, `node.data.stats` by reference.
 */
export function createStableList<T extends { id: string }>() {
  let previous = new Map<string, T>();
  return (items: T[]): T[] => {
    const next = new Map<string, T>();
    const list = items.map((item) => {
      const earlier = previous.get(item.id);
      const kept = earlier && similar(earlier, item, 2) ? earlier : item;
      next.set(item.id, kept);
      return kept;
    });
    previous = next;
    return list;
  };
}
