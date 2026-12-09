import type { Pipeline } from "./types.ts";

/** Node ids in an order where every node follows the nodes that feed it. Throws on a loop. */
export function topologicalOrder(pipeline: Pipeline) {
  const incoming = new Map(pipeline.nodes.map((node) => [node.id, 0]));
  for (const connection of pipeline.connections) {
    incoming.set(connection.target, (incoming.get(connection.target) ?? 0) + 1);
  }
  const ready = pipeline.nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  const order: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift() as string;
    order.push(id);
    for (const connection of pipeline.connections) {
      if (connection.source !== id) continue;
      const remaining = (incoming.get(connection.target) ?? 0) - 1;
      incoming.set(connection.target, remaining);
      if (remaining === 0) ready.push(connection.target);
    }
  }
  if (order.length !== pipeline.nodes.length) throw new Error("The pipeline contains a loop.");
  return order;
}
