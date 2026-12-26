/**
 * What the Studio's results drawer and result viewer show: the Output nodes of a finished run,
 * named by what they save, one page of results at a time grouped by source, and what can be shown
 * of each saved file. Plain TypeScript; `results-drawer.tsx` and `result-viewer.tsx` show it.
 */
import type { Delivery } from "@hexlode/core/engine";
import { HEADER_READ_BYTES, IMAGE_MIME_TYPES, inspectImageHeader } from "@hexlode/core/image-input";
import { FORMAT_NAMES } from "@hexlode/core/images";
import type { Pipeline } from "@hexlode/format";
import type { OutputResult } from "#/features/runs/run-results";
import type { RunSnapshot } from "#/features/runs/run-stats";
import type { Size } from "#/features/studio/viewer-math";
import { formatCount } from "#/lib/format";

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

const EXTENSION_FORMATS = new Map<string, keyof typeof FORMAT_NAMES>([
  ["jpg", "jpeg"],
  ["jpeg", "jpeg"],
  ["png", "png"],
  ["webp", "webp"],
  ["avif", "avif"],
  ["jxl", "jxl"],
  ["qoi", "qoi"],
  ["heic", "heic"],
  ["heif", "heic"],
]);
/** Formats every current browser shows in an image element. A worker draws the other images. */
const BROWSER_FORMATS = new Set(["jpeg", "png", "webp", "avif"]);

/** A file's format by its name, and how it can be shown. */
export function fileKind(name: string): {
  label: string;
  /** An image element, a drawing made by a worker, or not at all. */
  view: "image" | "drawn" | "none";
  /** The MIME type of an image. */
  type?: string;
} {
  const extension = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  const format = EXTENSION_FORMATS.get(extension);
  if (!format) return { label: extension.toUpperCase() || "File", view: "none" };
  return {
    label: FORMAT_NAMES[format],
    view: BROWSER_FORMATS.has(format) ? "image" : "drawn",
    type: IMAGE_MIME_TYPES[format],
  };
}

/** The pixel size a file's header states, or undefined when the header cannot be read. */
export async function headerSize(file: Blob): Promise<Size | undefined> {
  try {
    const { width, height } = inspectImageHeader(await file.slice(0, HEADER_READ_BYTES).arrayBuffer());
    return { width, height };
  } catch {
    return undefined;
  }
}

/** Whether two images have the same shape, give or take rounding, so a split lines them up. */
export function sameShape(a: Size, b: Size) {
  return Math.abs(a.width * b.height - b.width * a.height) <= Math.max(a.width, a.height, b.width, b.height);
}

/** Whether a result's file can be read back: saved, and not to a folder. */
export function canOpen(result: OutputResult, delivery: Delivery | undefined) {
  return result.status === "done" && result.place !== undefined && delivery?.archive !== undefined;
}

/** The open result with its place in the list and the ones either side, or null when not listed. */
export function viewedResult(results: OutputResult[], id: string | null) {
  const index = results.findIndex((result) => result.id === id);
  if (index === -1) return null;
  return {
    result: results[index],
    position: index + 1,
    total: results.length,
    previous: results[index - 1]?.id ?? null,
    next: results[index + 1]?.id ?? null,
  };
}

/** Whether any source made more than one result, so results need to say which is theirs. */
export function makesSeveral(results: OutputResult[]) {
  const seen = new Set<string>();
  return results.some(({ sourceKey }) => {
    if (sourceKey === undefined) return false;
    if (seen.has(sourceKey)) return true;
    seen.add(sourceKey);
    return false;
  });
}

/** Results in file order, split where the source changes. */
export function groupBySource(results: OutputResult[]) {
  const groups: { key: string; results: OutputResult[] }[] = [];
  for (const result of results) {
    // Refused files and combined files belong to no source.
    const key = result.sourceKey ?? (result.status === "refused" ? "refused" : "combined");
    const last = groups.at(-1);
    if (last?.key === key) last.results.push(result);
    else groups.push({ key, results: [result] });
  }
  return groups;
}

/** What to add about files saved into a folder under a numbered name, or nothing. */
export function renamedNote({ renamed }: Delivery) {
  if (!renamed) return "";
  return renamed === 1
    ? "1 file got a number because its name was taken."
    : `${formatCount(renamed)} files got a number because their names were taken.`;
}
