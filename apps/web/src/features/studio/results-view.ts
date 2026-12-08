/**
 * What the Studio's results drawer lists: the Output nodes of a finished run, named by what they
 * save, and one page of results at a time. Plain TypeScript; `results-drawer.tsx` shows it.
 */
import type { Pipeline } from "@hexlode/format";
import type { RunSnapshot } from "#/features/runs/run-stats";

export interface ResultOutput {
  id: string;
  label: string;
}

/** The Output nodes to show results for; none before a run ends. */
export function resultOutputs(pipeline: Pipeline, snapshot: RunSnapshot): ResultOutput[] {
  if (snapshot.status === "idle" || snapshot.status === "running") return [];
  const seen = new Map<string, number>();
  return pipeline.nodes
    .filter((node) => node.type === "output")
    .map((node) => {
      const { destination, archiveName } = node.settings;
      const name = destination === "folder" ? "Folder" : `${String(archiveName || "hexlode")}.zip`;
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      return { id: node.id, label: count === 1 ? name : `${name} (${count})` };
    });
}

/** The items on a page, from 1; past the end, the last page. */
export function pageOf<T>(items: readonly T[], page: number, size: number): T[] {
  const last = Math.max(1, Math.ceil(items.length / size));
  const start = (Math.min(Math.max(1, page), last) - 1) * size;
  return items.slice(start, start + size);
}
