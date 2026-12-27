import type { Pipeline } from "@hexlode/format";

/** A node's place in a small drawing of its pipeline: steps from the start, and which branch. */
export interface GraphCell {
  id: string;
  type: string;
  column: number;
  row: number;
}

/** Places every node one column after the last node that feeds it, with branches under each other. */
export function graphCells({ nodes, connections }: Pipeline): GraphCell[] {
  const columns = new Map(nodes.map(({ id }) => [id, 0]));
  // A pipeline has no loops, so after one pass per node every column has settled.
  for (let pass = 1; pass < nodes.length; pass += 1) {
    for (const { source, target } of connections) {
      columns.set(target, Math.max(columns.get(target) ?? 0, (columns.get(source) ?? 0) + 1));
    }
  }
  const taken = new Map<number, number>();
  return nodes.map(({ id, type }) => {
    const column = columns.get(id) ?? 0;
    const row = taken.get(column) ?? 0;
    taken.set(column, row + 1);
    return { id, type, column, row };
  });
}
