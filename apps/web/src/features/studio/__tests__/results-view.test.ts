import { describe, expect, it } from "vite-plus/test";

import type { Pipeline } from "@hexlode/format";
import { createRunStats } from "#/features/runs/run-stats";
import { pageOf, resultOutputs } from "#/features/studio/results-view";

const pipeline: Pipeline = {
  nodes: [
    { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
    { id: "web", type: "output", settings: { archiveName: "web" }, position: { x: 0, y: 0 } },
    { id: "convert", type: "convert", settings: {}, position: { x: 0, y: 0 } },
    { id: "print", type: "output", settings: {}, position: { x: 0, y: 0 } },
    { id: "copy", type: "output", settings: { archiveName: "hexlode" }, position: { x: 0, y: 0 } },
    { id: "disk", type: "output", settings: { destination: "folder" }, position: { x: 0, y: 0 } },
  ],
  connections: [],
};

function snapshot(finish: boolean) {
  const stats = createRunStats();
  stats.apply({ type: "run-started", runId: "r", itemCount: 1 });
  if (finish) stats.apply({ type: "run-finished", runId: "r", status: "cancelled", ms: 1 });
  stats.flush();
  return stats.snapshot();
}

describe("resultOutputs", () => {
  it("names each Output node by what it saves, once the run is over", () => {
    expect(resultOutputs(pipeline, snapshot(true))).toEqual([
      { id: "web", label: "web.zip" },
      { id: "print", label: "hexlode.zip" },
      { id: "copy", label: "hexlode.zip (2)" },
      { id: "disk", label: "Folder" },
    ]);
  });

  it("has nothing to show before a run or while it runs", () => {
    expect(resultOutputs(pipeline, snapshot(false))).toEqual([]);
    expect(resultOutputs(pipeline, createRunStats().snapshot())).toEqual([]);
  });
});

describe("pageOf", () => {
  const items = Array.from({ length: 125 }, (_, index) => index);

  it("gives the items of a page, starting at page 1", () => {
    expect(pageOf(items, 1, 50)).toEqual(items.slice(0, 50));
    expect(pageOf(items, 3, 50)).toEqual([100, 101, 102, 103, 104, ...items.slice(105)]);
  });

  it("shows the last page when the list shrinks under the page asked for", () => {
    expect(pageOf(items.slice(0, 20), 3, 50)).toEqual(items.slice(0, 20));
  });
});
