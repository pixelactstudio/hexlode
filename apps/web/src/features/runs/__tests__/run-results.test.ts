import { describe, expect, it } from "vite-plus/test";

import type { SourceItem } from "@hexlode/core/engine";
import type { RunControllerState } from "#/features/runs/run-controller";
import { chooseResults, outputResults, resultCounts, sizeOutcome } from "#/features/runs/run-results";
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

/** A finished run of three files to two Output nodes: a done, b failed, c only reaches print. */
function finishedRun(status: "complete" | "cancelled" = "complete") {
  const stats = createRunStats();
  stats.setOutputNodes(["web", "print"]);
  stats.setSourceKeys(["a", "b", "c", "d"]);
  stats.apply({ type: "run-started", runId: "r", itemCount: 4 });
  stats.apply({ type: "node-item", nodeId: "web", source: 0, status: "processed", ms: 1 });
  stats.apply({
    type: "node-item",
    nodeId: "resize",
    source: 1,
    status: "failed",
    ms: 1,
    error: "The image is too large.",
  });
  stats.apply({ type: "node-item", nodeId: "print", source: 2, status: "processed", ms: 1 });
  for (const index of [0, 1, 2]) stats.apply({ type: "item-finished", index });
  stats.apply({
    type: "delivery-ready",
    nodeId: "web",
    delivery: {
      nodeId: "web",
      bytes: 0,
      files: [
        { name: "a.webp", size: 400, source: 0 },
        { name: "a-small.webp", size: 100, source: 0 },
      ],
    },
  });
  stats.apply({ type: "run-finished", runId: "r", status, ms: 5 });
  stats.flush();
  return {
    sources: [source(0, "a", 1000), source(1, "b", 2000), source(2, "c", 500), source(3, "d", 10)],
    refused: [{ name: "notes.txt", code: "not_an_image", reason: "This is not an image." }],
    running: false,
    stats: stats.snapshot(),
  } as unknown as RunControllerState;
}

describe("output results", () => {
  it("lists each file an Output node saved beside its input, then the items that missed it", () => {
    const results = outputResults(finishedRun(), "web");
    expect(
      results.map(({ name, status, before, after, saved, detail }) => ({
        name,
        status,
        before,
        after,
        saved,
        detail,
      })),
    ).toEqual([
      { name: "a.webp", status: "done", before: 1000, after: 400, saved: 600, detail: "" },
      { name: "a-small.webp", status: "done", before: 1000, after: 100, saved: 900, detail: "" },
      {
        name: "b.jpg",
        status: "failed",
        before: 2000,
        after: null,
        saved: null,
        detail: "The image is too large.",
      },
      {
        name: "c.jpg",
        status: "skipped",
        before: 500,
        after: null,
        saved: null,
        detail: "This image does not reach this Output.",
      },
      {
        name: "d.jpg",
        status: "skipped",
        before: 10,
        after: null,
        saved: null,
        detail: "This image does not reach this Output.",
      },
      {
        name: "notes.txt",
        status: "refused",
        before: null,
        after: null,
        saved: null,
        detail: "This is not an image.",
      },
    ]);
    expect(results[1]).toMatchObject({ sourceKey: "a", place: 1 });
  });

  it("lists a file combined from many images, and does not call those images skipped", () => {
    const run = finishedRun();
    const delivery = { nodeId: "web", bytes: 0, files: [{ name: "images.pdf", size: 900 }] };
    const results = outputResults(
      { ...run, stats: { ...run.stats, deliveries: { web: delivery }, sources: {} } },
      "web",
    );
    expect(results.map(({ name, status, before, after, place }) => ({ name, status, before, after, place }))).toEqual([
      { name: "images.pdf", status: "done", before: null, after: 900, place: 0 },
      { name: "notes.txt", status: "refused", before: null, after: null, place: undefined },
    ]);
    // Its bytes have no one input to be set against.
    expect(resultCounts(results)).toMatchObject({ done: 1, before: 0, after: 0 });
  });

  it("says which items a cancelled run never reached", () => {
    const results = outputResults(finishedRun("cancelled"), "web");
    expect(results.find((result) => result.name === "d.jpg")).toMatchObject({
      status: "skipped",
      detail: "The run was cancelled before this image.",
    });
  });

  it("sorts by size saved and narrows to failed or skipped items", () => {
    const results = outputResults(finishedRun(), "web");
    expect(chooseResults(results, { order: "saved", filter: "all" }).map((r) => r.name)).toEqual([
      "a-small.webp",
      "a.webp",
      "b.jpg",
      "c.jpg",
      "d.jpg",
      "notes.txt",
    ]);
    expect(chooseResults(results, { order: "files", filter: "failed" }).map((r) => r.name)).toEqual([
      "b.jpg",
      "notes.txt",
    ]);
    expect(chooseResults(results, { order: "files", filter: "skipped" }).map((r) => r.name)).toEqual([
      "c.jpg",
      "d.jpg",
    ]);
    expect(resultCounts(results)).toEqual({
      done: 2,
      failed: 2,
      skipped: 2,
      before: 1000,
      after: 500,
    });
  });
});

describe("the size outcome of a run", () => {
  it("says how much smaller or larger the images got", () => {
    expect(sizeOutcome(1000, 160)).toBe("84% smaller");
    expect(sizeOutcome(1000, 1120)).toBe("12% larger");
    expect(sizeOutcome(1000, 25_000)).toBe("2,400% larger");
    expect(sizeOutcome(1000, 1001)).toBe("About the same size");
  });

  it("never claims that nothing is left, and says nothing when nothing was saved", () => {
    expect(sizeOutcome(1_000_000, 1)).toBe("99% smaller");
    expect(sizeOutcome(1000, 0)).toBeNull();
    expect(sizeOutcome(0, 10)).toBeNull();
  });
});
