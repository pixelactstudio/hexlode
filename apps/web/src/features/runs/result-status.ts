import type { ResultRow } from "#/features/runs/run-results";

/** The status dot and the word for how a run went for one image. */
export const RESULT_STATUS = {
  waiting: { dot: "neutral", label: "Waiting" },
  running: { dot: "accent", label: "Working" },
  done: { dot: "success", label: "Done" },
  skipped: { dot: "warning", label: "Skipped" },
  failed: { dot: "error", label: "Failed" },
  refused: { dot: "error", label: "Refused" },
} as const satisfies Record<ResultRow["status"], { dot: string; label: string }>;
