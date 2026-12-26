/**
 * The results of one Output node after a run: each file it saved beside the image it came from,
 * then the images that failed, skipped it or were refused, with the reason. Plain TypeScript; the
 * Studio's results drawer shows these.
 */
import type { RunControllerState } from "#/features/runs/run-controller";
import { formatCount } from "#/lib/format";

/** One image of a run: its sizes before and after, and how it went. */
export interface ResultRow extends Record<string, unknown> {
  id: string;
  name: string;
  before: number | null;
  after: number | null;
  status: "waiting" | "running" | "done" | "skipped" | "failed" | "refused";
  detail: string;
}

export const ADDED_LATE = "Added during the run. Run again to include it.";

/** Whether an image was added during or after the run on show began, so it waits for the next. */
export function isWaiting(
  { runKeys, running, stats }: Pick<RunControllerState, "runKeys" | "running" | "stats">,
  key: string,
) {
  return Boolean(runKeys) && (running || stats.status !== "idle") && !runKeys?.has(key);
}

/** How each image of a tool page's run went: each source file, then the refused ones. */
export function resultRows(state: RunControllerState): ResultRow[] {
  const { stats } = state;
  const running = state.running || stats.status === "running";
  const rows: ResultRow[] = state.sources.map((source): ResultRow => {
    if (isWaiting(state, source.key)) {
      return {
        id: source.key,
        name: source.meta.name,
        before: source.meta.size ?? null,
        after: null,
        status: "waiting",
        detail: ADDED_LATE,
      };
    }
    const row = stats.sources[source.key];
    const finished = stats.status !== "idle" && row !== undefined && row.status !== "pending";
    const inFlight = running && source.index < stats.finishedItems + state.workers;
    let status: ResultRow["status"] = inFlight ? "running" : "waiting";
    if (finished) status = row.status as ResultRow["status"];
    return {
      id: source.key,
      name: source.meta.name,
      before: source.meta.size ?? null,
      after: finished && row.status === "done" ? (row.outputBytes ?? null) : null,
      status,
      detail: row?.error ?? row?.warnings[0] ?? "",
    };
  });
  for (const refused of state.refused) {
    rows.push({
      id: `refused:${refused.name}`,
      name: refused.name,
      before: null,
      after: null,
      status: "refused",
      detail: refused.reason,
    });
  }
  return rows;
}

/** How much smaller or larger a run made its images, in words, or null when it saved nothing. */
export function sizeOutcome(before: number, after: number) {
  if (before <= 0 || after <= 0) return null;
  const change = Math.round((1 - after / before) * 100);
  if (change === 0) return "About the same size";
  // Something is always left, so a tiny file never reads as 100% smaller.
  return change > 0 ? `${Math.min(99, change)}% smaller` : `${formatCount(-change)}% larger`;
}

export interface OutputResult extends ResultRow {
  /** Bytes saved against the input; negative when the file grew. */
  saved: number | null;
  /** The source file the result came from; absent for refused and combined files. */
  sourceKey?: string;
  /** The file's place in the delivery's file list, to read it back for a thumbnail. */
  place?: number;
}

export type ResultFilter = "all" | "failed" | "skipped";
export type ResultOrder = "files" | "saved";

export const NOT_REACHED = "This image does not reach this Output.";
export const NOT_RUN = "The run was cancelled before this image.";
export function outputResults(
  state: Pick<RunControllerState, "sources" | "refused" | "stats" | "running" | "runKeys">,
  nodeId: string,
): OutputResult[] {
  const { stats } = state;
  const delivery = stats.deliveries[nodeId];
  const finished = !state.running && stats.status !== "running" && stats.status !== "idle";
  const results: OutputResult[] = [];
  // A combining node makes files out of many images, so no source claims them.
  const combined = (delivery?.files ?? []).flatMap((file, place) =>
    file.source === undefined ? [{ place, file }] : [],
  );
  for (const source of state.sources) {
    const row = stats.sources[source.key];
    const before = source.meta.size ?? null;
    const base = { before, sourceKey: source.key, detail: row?.warnings[0] ?? "" };
    if (isWaiting(state, source.key)) {
      results.push({
        ...base,
        id: source.key,
        name: source.meta.name,
        status: "waiting",
        after: null,
        saved: null,
        detail: ADDED_LATE,
      });
      continue;
    }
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
    // It may be part of a combined file, so it is not said to have missed this Output.
    if (combined.length > 0) continue;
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
  for (const { place, file } of combined) {
    results.push({
      id: `combined:${place}`,
      name: file.name,
      status: "done",
      before: null,
      after: file.size,
      saved: null,
      detail: "",
      place,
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
  return kept.toSorted((a, b) => (b.saved ?? Number.NEGATIVE_INFINITY) - (a.saved ?? Number.NEGATIVE_INFINITY));
}

/**
 * Totals for the drawer's header: input bytes count once per image that made files. Combined
 * files have no one input, so their bytes stay out of the comparison.
 */
export function resultCounts(results: OutputResult[]) {
  const counted = new Set<string>();
  const totals = { done: 0, failed: 0, skipped: 0, before: 0, after: 0 };
  for (const result of results) {
    if (isFailure(result)) totals.failed += 1;
    else if (result.status === "skipped") totals.skipped += 1;
    if (result.status !== "done") continue;
    totals.done += 1;
    if (!result.sourceKey) continue;
    totals.after += result.after ?? 0;
    if (!counted.has(result.sourceKey)) {
      counted.add(result.sourceKey);
      totals.before += result.before ?? 0;
    }
  }
  return totals;
}
