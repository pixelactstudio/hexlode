import { describe, expect, it } from "vite-plus/test";

import type { SourceItem } from "@hexlode/core/engine";
import { resultRows } from "#/features/runs/results-table";
import type { RunControllerState } from "#/features/runs/run-controller";
import { createRunStats } from "#/features/runs/run-stats";

function source(index: number, key: string, size: number): SourceItem {
  return {
    index,
    key,
    meta: {
      kind: "image",
      format: "jpeg",
      name: `${key}.jpg`,
      size,
      source: { size, format: "jpeg" },
    },
  };
}

describe("result rows", () => {
  it("finds each row by source key, not by position", () => {
    const stats = createRunStats({ outputNodeId: "out" });
    stats.setSourceKeys(["a", "b"]);
    stats.apply({ type: "run-started", runId: "r", itemCount: 2 });
    stats.apply({
      type: "node-item",
      nodeId: "convert",
      source: 0,
      status: "failed",
      ms: 1,
      error: "Bad data",
    });
    stats.apply({ type: "item-finished", index: 0 });
    stats.apply({ type: "node-item", nodeId: "out", source: 1, status: "processed", ms: 1 });
    stats.apply({ type: "item-finished", index: 1 });
    stats.apply({ type: "run-finished", runId: "r", status: "complete", ms: 2 });
    // File a was removed after the run, so b is now the first source.
    const state = {
      sources: [source(0, "b", 100)],
      refused: [],
      running: false,
      workers: 1,
      stats: stats.snapshot(),
    } as unknown as RunControllerState;
    expect(resultRows(state)).toMatchObject([{ id: "b", status: "done", detail: "" }]);
  });
});
