/**
 * The results of one Output node after a run: each file it saved beside the image it came from,
 * then the images that failed, skipped it or were refused, with the reason. Plain TypeScript; the
 * Studio's results drawer shows these.
 */
import type { ResultRow } from "#/features/runs/results-table";
import type { RunControllerState } from "#/features/runs/run-controller";

export interface OutputResult extends ResultRow {
  /** Bytes saved against the input; negative when the file grew. */
  saved: number | null;
  /** The source file the result came from; absent for refused files. */
  sourceKey?: string;
  /** The file's place in the delivery's file list, to read it back for a thumbnail. */
  place?: number;
}

export type ResultFilter = "all" | "failed" | "skipped";
export type ResultOrder = "files" | "saved";

export const NOT_REACHED = "This image does not reach this Output.";
export const NOT_RUN = "The run was cancelled before this image.";

export function outputResults(
  state: Pick<RunControllerState, "sources" | "refused" | "stats" | "running">,
  nodeId: string,
): OutputResult[] {
  const { stats } = state;
  const delivery = stats.deliveries[nodeId];
  const finished = !state.running && stats.status !== "running" && stats.status !== "idle";
  const results: OutputResult[] = [];
  for (const source of state.sources) {
    const row = stats.sources[source.key];
    const before = source.meta.size ?? null;
    const base = { before, sourceKey: source.key, detail: row?.warnings[0] ?? "" };
    const places = row?.files?.[nodeId] ?? [];
    const files = delivery
      ? places.flatMap((place) => {
          const file = delivery.files[place];
          return file ? [{ place, file }] : [];
        })
      : [];
    if (files.length > 0) {
      for (const { place, file } of files) {
        results.push({
          ...base,
          id: `${source.key}:${place}`,
          name: file.name,
          status: "done",
          after: file.size,
          saved: before === null ? null : before - file.size,
          place,
        });
      }
      continue;
    }
    const bytes = row?.outputs?.[nodeId];
    if (bytes !== undefined) {
      // Saved, but the delivery is not ready or did not list it.
      results.push({
        ...base,
        id: source.key,
        name: source.meta.name,
        status: "done",
        after: bytes,
        saved: before === null ? null : before - bytes,
      });
      continue;
    }
    if (row?.status === "failed") {
      results.push({
        ...base,
        id: source.key,
        name: source.meta.name,
        status: "failed",
        after: null,
        saved: null,
        detail: row.error ?? "The image failed.",
      });
      continue;
    }
    const notRun = (!row || row.status === "pending") && stats.status === "cancelled";
    results.push({
      ...base,
      id: source.key,
      name: source.meta.name,
      status: finished ? "skipped" : "waiting",
      after: null,
      saved: null,
      detail: finished ? (notRun ? NOT_RUN : NOT_REACHED) : "",
    });
  }
  for (const refused of state.refused) {
    results.push({
      id: `refused:${refused.name}`,
      name: refused.name,
      status: "refused",
      before: null,
      after: null,
      saved: null,
      detail: refused.reason,
    });
  }
  return results;
}

const isFailure = (result: OutputResult) => result.status === "failed" || result.status === "refused";

/** The results to show: narrowed by status, then in file order or by bytes saved, most first. */
export function chooseResults(
  results: OutputResult[],
  { filter, order }: { filter: ResultFilter; order: ResultOrder },
) {
  const kept =
    filter === "failed"
      ? results.filter(isFailure)
      : filter === "skipped"
        ? results.filter((result) => result.status === "skipped")
        : results;
  if (order === "files") return kept;
  // A stable sort keeps file order among results without a size.
  return [...kept].sort((a, b) => (b.saved ?? Number.NEGATIVE_INFINITY) - (a.saved ?? Number.NEGATIVE_INFINITY));
}

/** Totals for the drawer's header: input bytes count once per image that made files. */
export function resultCounts(results: OutputResult[]) {
  const counted = new Set<string>();
  const totals = { done: 0, failed: 0, skipped: 0, before: 0, after: 0 };
  for (const result of results) {
    if (isFailure(result)) totals.failed += 1;
    else if (result.status === "skipped") totals.skipped += 1;
    if (result.status !== "done") continue;
    totals.done += 1;
    totals.after += result.after ?? 0;
    if (result.sourceKey && !counted.has(result.sourceKey)) {
      counted.add(result.sourceKey);
      totals.before += result.before ?? 0;
    }
  }
  return totals;
}
