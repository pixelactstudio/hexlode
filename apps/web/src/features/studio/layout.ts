/**
 * A tidy layout for a pipeline: a layered drawing that reads left to right. Plain TypeScript.
 *
 * 1. Each node goes in the column of its longest path from a node nothing feeds, so every
 *    connection points right.
 * 2. Each column is ordered to reduce crossings: a few barycenter sweeps, keeping the order with
 *    the fewest crossings, ties broken by where the nodes were.
 * 3. Each node is placed level with the middle of the nodes that feed it, pushed down where it
 *    would overlap the node above.
 *
 * Nodes without connections go in a row below. The result is snapped to the canvas grid and
 * starts at the top left corner of the pipeline as it was.
 */
import type { Connection, Pipeline } from "@hexlode/format";

export interface LayoutSize {
  width: number;
  height: number;
}

export interface LayoutOptions {
  /** Measured node sizes; others use `defaultSize`. */
  sizes?: Record<string, LayoutSize>;
  defaultSize?: LayoutSize;
  /** The output ports of nodes with several, in order, so their branches keep that order. */
  ports?: Record<string, readonly string[]>;
  columnGap?: number;
  rowGap?: number;
  grid?: number;
}

type Point = { x: number; y: number };

const SWEEPS = 8;

/** Each node's place within its column. */
function indexIn(order: string[][]) {
  const index = new Map<string, number>();
  for (const column of order) {
    for (const [i, id] of column.entries()) index.set(id, i);
  }
  return index;
}

export function layoutPipeline(
  pipeline: Pipeline,
  {
    sizes = {},
    defaultSize = { width: 224, height: 80 },
    ports = {},
    columnGap = 80,
    rowGap = 40,
    grid = 20,
  }: LayoutOptions = {},
): Record<string, Point> {
  if (pipeline.nodes.length === 0) return {};
  const byId = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const sizeOf = (id: string) => {
    const size = sizes[id] ?? defaultSize;
    return { width: size.width, height: Math.ceil(size.height / grid) * grid };
  };
  // Sorting first makes the result independent of the order nodes and connections are listed.
  const where = (id: string) => byId.get(id)?.position ?? { x: 0, y: 0 };
  const byPlace = (a: string, b: string) =>
    where(a).y - where(b).y || where(a).x - where(b).x || (a < b ? -1 : a > b ? 1 : 0);
  const ids = pipeline.nodes.map((node) => node.id).toSorted(byPlace);
  const links = pipeline.connections
    .filter((link) => byId.has(link.source) && byId.has(link.target) && link.source !== link.target)
    .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const linked = new Set(links.flatMap((link) => [link.source, link.target]));
  const graph = ids.filter((id) => linked.has(id));
  const loose = ids.filter((id) => !linked.has(id));

  const portRank = (link: Connection) => {
    const list = ports[link.source];
    if (!list || list.length < 2) return 0;
    const index = list.indexOf(link.sourcePort);
    // Within (-0.5, 0.5), so ports order a parent's children without passing other parents.
    return ((index < 0 ? list.length : index) + 1) / (list.length + 2) - 0.5;
  };

  // 1. Columns by longest path.
  const layer = new Map<string, number>(graph.map((id) => [id, 0]));
  const incoming = new Map<string, number>(graph.map((id) => [id, 0]));
  for (const link of links) incoming.set(link.target, (incoming.get(link.target) ?? 0) + 1);
  const ready = graph.filter((id) => incoming.get(id) === 0);
  const seen = new Set<string>();
  while (ready.length > 0) {
    const id = ready.shift() as string;
    seen.add(id);
    for (const link of links) {
      if (link.source !== id) continue;
      layer.set(link.target, Math.max(layer.get(link.target) ?? 0, (layer.get(id) ?? 0) + 1));
      const left = (incoming.get(link.target) ?? 0) - 1;
      incoming.set(link.target, left);
      if (left === 0) ready.push(link.target);
    }
  }
  // A loop cannot be saved, but a layout should not fail on one: its nodes keep column 0.
  const columnCount = Math.max(0, ...graph.map((id) => layer.get(id) ?? 0)) + 1;
  let columns: string[][] = Array.from({ length: columnCount }, () => []);
  for (const id of graph) columns[layer.get(id) ?? 0].push(id);

  // 2. Order columns to reduce crossings.
  const crossings = (order: string[][]) => {
    const index = indexIn(order);
    let count = 0;
    for (let i = 0; i < links.length; i++) {
      for (let j = i + 1; j < links.length; j++) {
        const a = links[i];
        const b = links[j];
        if (layer.get(a.source) !== layer.get(b.source)) continue;
        if (layer.get(a.target) !== layer.get(b.target)) continue;
        const from = (index.get(a.source) ?? 0) + portRank(a) - ((index.get(b.source) ?? 0) + portRank(b));
        const to = (index.get(a.target) ?? 0) - (index.get(b.target) ?? 0);
        if (from * to < 0) count += 1;
      }
    }
    return count;
  };
  const sweep = (order: string[][], downward: boolean) => {
    const next = order.map((column) => [...column]);
    const range = downward
      ? next.map((_, i) => i).slice(1)
      : next
          .map((_, i) => i)
          .slice(0, -1)
          .toReversed();
    for (const c of range) {
      const index = indexIn(next);
      const barycenter = (id: string, fallback: number) => {
        const neighbours = links.flatMap((link) => {
          if (downward && link.target === id && (layer.get(link.source) ?? 0) < c) {
            return [(index.get(link.source) ?? 0) + portRank(link)];
          }
          if (!downward && link.source === id && (layer.get(link.target) ?? 0) > c) {
            return [(index.get(link.target) ?? 0) - portRank(link)];
          }
          return [];
        });
        if (neighbours.length === 0) return fallback;
        return neighbours.reduce((sum, value) => sum + value, 0) / neighbours.length;
      };
      next[c] = next[c]
        .map((id, i) => ({ id, i, at: barycenter(id, i) }))
        .toSorted((a, b) => a.at - b.at || a.i - b.i)
        .map(({ id }) => id);
    }
    return next;
  };
  let best = columns;
  let fewest = crossings(columns);
  for (let i = 0; i < SWEEPS && fewest > 0; i++) {
    columns = sweep(columns, i % 2 === 0);
    const count = crossings(columns);
    if (count < fewest) {
      best = columns;
      fewest = count;
    }
  }
  columns = best;

  // 3. Places: x by column, y level with the nodes that feed each node.
  const placed = new Map<string, Point>();
  let x = 0;
  for (const [c, column] of columns.entries()) {
    const width = Math.max(...column.map((id) => sizeOf(id).width));
    const desired = column.map((id) => {
      const parents = links.filter((link) => link.target === id && placed.has(link.source));
      if (c === 0 || parents.length === 0) return null;
      const middle =
        parents.reduce((sum, link) => {
          const parent = placed.get(link.source) as Point;
          return sum + parent.y + sizeOf(link.source).height / 2;
        }, 0) / parents.length;
      return middle - sizeOf(id).height / 2;
    });
    const tops: number[] = [];
    let bottom = Number.NEGATIVE_INFINITY;
    for (const [i, id] of column.entries()) {
      const top = Math.max(desired[i] ?? bottom + rowGap, bottom + rowGap);
      tops.push(Number.isFinite(top) ? top : 0);
      bottom = tops[i] + sizeOf(id).height;
    }
    // Moving the whole column keeps its gaps: centre it on what its nodes asked for.
    const wanted = desired.flatMap((top, i) => (top === null ? [] : [top - tops[i]]));
    const total = bottom - tops[0];
    const shift =
      wanted.length > 0 ? wanted.reduce((sum, value) => sum + value, 0) / wanted.length : -total / 2 - tops[0];
    for (const [i, id] of column.entries()) placed.set(id, { x, y: tops[i] + shift });
    x += width + columnGap;
  }

  // Nodes without connections, in a row below.
  const looseY =
    placed.size > 0 ? Math.max(...[...placed].map(([id, point]) => point.y + sizeOf(id).height)) + rowGap * 2 : 0;
  let looseX = 0;
  for (const id of loose) {
    placed.set(id, { x: looseX, y: looseY });
    looseX += sizeOf(id).width + columnGap;
  }

  // Start where the pipeline started, on the grid.
  const fromX = Math.min(...pipeline.nodes.map((node) => node.position.x));
  const fromY = Math.min(...pipeline.nodes.map((node) => node.position.y));
  const minX = Math.min(...[...placed.values()].map((point) => point.x));
  const minY = Math.min(...[...placed.values()].map((point) => point.y));
  const snap = (value: number) => Math.round(value / grid) * grid + 0;
  const result: Record<string, Point> = {};
  for (const id of ids) {
    const point = placed.get(id) as Point;
    result[id] = { x: snap(point.x - minX + fromX), y: snap(point.y - minY + fromY) };
  }
  return result;
}

export interface RoomOptions {
  /** Measured node sizes; others use `defaultSize`. */
  sizes?: Record<string, LayoutSize>;
  defaultSize: LayoutSize;
  /** The least space between a node and the next. */
  gap: number;
  grid: number;
}

/**
 * Room for a node just put into a connection: the node moves right of the nodes that feed it,
 * level with its source when it is nearly so, and everything after it moves right as far as it
 * needs to clear the node, keeping its shape.
 * Returns only the nodes that move.
 */
export function makeRoom(
  pipeline: Pipeline,
  nodeId: string,
  { sizes = {}, defaultSize, gap, grid }: RoomOptions,
): Record<string, Point> {
  const byId = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const node = byId.get(nodeId);
  if (!node) return {};
  const widthOf = (id: string) => (sizes[id] ?? defaultSize).width;
  const up = (value: number) => Math.ceil(value / grid) * grid;
  const sources = pipeline.connections
    .filter((link) => link.target === nodeId)
    .flatMap((link) => byId.get(link.source) ?? []);
  const x = Math.max(node.position.x, ...sources.map((source) => up(source.position.x + widthOf(source.id) + gap)));
  // Dropped nearly level with the one node that feeds it, it lines up with that node.
  const level = sources.length === 1 && Math.abs(sources[0].position.y - node.position.y) <= gap;
  const y = level ? sources[0].position.y : node.position.y;
  const moved: Record<string, Point> = {};
  if (x !== node.position.x || y !== node.position.y) moved[nodeId] = { x, y };

  const targets = pipeline.connections
    .filter((link) => link.source === nodeId)
    .flatMap((link) => byId.get(link.target) ?? []);
  const reach = up(x + widthOf(nodeId) + gap);
  const shift = Math.max(0, ...targets.map((target) => reach - target.position.x));
  if (shift === 0) return moved;
  // Everything after the node moves together.
  const after = new Set<string>();
  const queue = targets.map((target) => target.id);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (after.has(id) || id === nodeId) continue;
    after.add(id);
    for (const link of pipeline.connections) if (link.source === id) queue.push(link.target);
  }
  for (const id of after) {
    const { position } = byId.get(id) as Pipeline["nodes"][number];
    moved[id] = { x: position.x + shift, y: position.y };
  }
  return moved;
}
