import { describe, expect, it } from "vite-plus/test";

import type { Delivery } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import type { OutputResult } from "#/features/runs/run-results";
import { createRunStats } from "#/features/runs/run-stats";
import {
  canOpen,
  fileKind,
  groupBySource,
  headerSize,
  makesSeveral,
  pageOf,
  renamedNote,
  resultOutputs,
  sameShape,
  viewedResult,
} from "#/features/studio/results-view";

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

function result(id: string, more: Partial<OutputResult> = {}): OutputResult {
  return { id, name: `${id}.jpg`, status: "done", before: 10, after: 5, saved: 5, detail: "", place: 0, ...more };
}

describe("fileKind", () => {
  it("names a file's format and says how it can be shown", () => {
    expect(fileKind("a.JPG")).toEqual({ label: "JPEG", view: "image", type: "image/jpeg" });
    expect(fileKind("web/a.v2.webp")).toEqual({ label: "WebP", view: "image", type: "image/webp" });
    expect(fileKind("a.jxl")).toEqual({ label: "JPEG XL", view: "drawn", type: "image/jxl" });
    expect(fileKind("a.heif")).toMatchObject({ label: "HEIC", view: "drawn" });
    expect(fileKind("a.qoi")).toMatchObject({ view: "drawn" });
  });

  it("does not show files that are not images", () => {
    expect(fileKind("a.palette.json")).toEqual({ label: "JSON", view: "none" });
    expect(fileKind("favicon.ico")).toEqual({ label: "ICO", view: "none" });
    expect(fileKind("out.pdf")).toEqual({ label: "PDF", view: "none" });
    expect(fileKind("LICENCE")).toEqual({ label: "File", view: "none" });
    expect(fileKind("a.constructor")).toEqual({ label: "CONSTRUCTOR", view: "none" });
  });
});

describe("headerSize", () => {
  it("reads the pixel size from a file's header, or nothing", async () => {
    // A QOI header: the magic, then width and height as big-endian numbers.
    const qoi = new Uint8Array([0x71, 0x6f, 0x69, 0x66, 0, 0, 0, 48, 0, 0, 0, 32, 4, 0]);
    expect(await headerSize(new Blob([qoi]))).toEqual({ width: 48, height: 32 });
    expect(await headerSize(new Blob(["not an image"]))).toBeUndefined();
  });
});

describe("sameShape", () => {
  it("allows for rounding when an image was resized", () => {
    expect(sameShape({ width: 48, height: 32 }, { width: 5, height: 3 })).toBe(true);
    expect(sameShape({ width: 4000, height: 3000 }, { width: 1333, height: 1000 })).toBe(true);
  });

  it("tells a turned or cropped image apart", () => {
    expect(sameShape({ width: 48, height: 32 }, { width: 32, height: 48 })).toBe(false);
    expect(sameShape({ width: 48, height: 32 }, { width: 32, height: 32 })).toBe(false);
  });
});

describe("canOpen", () => {
  const saved: Delivery = { nodeId: "out", files: [], bytes: 0, archive: new Blob() };

  it("opens saved files, not failures and not files that went to a folder", () => {
    expect(canOpen(result("a"), saved)).toBe(true);
    expect(canOpen(result("a", { status: "failed" }), saved)).toBe(false);
    expect(canOpen(result("a", { place: undefined }), saved)).toBe(false);
    expect(canOpen(result("a"), { nodeId: "out", files: [], bytes: 0 })).toBe(false);
    expect(canOpen(result("a"), undefined)).toBe(false);
  });
});

describe("viewedResult", () => {
  const results = [result("a"), result("b"), result("c")];

  it("gives the results either side of the open one", () => {
    expect(viewedResult(results, "b")).toMatchObject({ position: 2, total: 3, previous: "a", next: "c" });
    expect(viewedResult(results, "a")).toMatchObject({ previous: null, next: "b" });
    expect(viewedResult(results, "c")).toMatchObject({ previous: "b", next: null });
  });

  it("is nothing when the result is not listed", () => {
    expect(viewedResult(results, "d")).toBeNull();
    expect(viewedResult(results, null)).toBeNull();
  });
});

describe("grouping by source", () => {
  const results = [
    result("a1", { sourceKey: "a" }),
    result("a2", { sourceKey: "a" }),
    result("b1", { sourceKey: "b" }),
    result("pdf"),
    result("notes", { status: "refused" }),
  ];

  it("is needed once a source made more than one result", () => {
    expect(makesSeveral(results)).toBe(true);
    expect(makesSeveral(results.slice(1))).toBe(false);
  });

  it("splits the list where the source changes, combined and refused files apart", () => {
    expect(groupBySource(results).map((group) => [group.key, group.results.map((r) => r.id)])).toEqual([
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
      ["combined", ["pdf"]],
      ["refused", ["notes"]],
    ]);
  });
});

describe("the note about numbered names", () => {
  it("says how many files got a number, and nothing when none did", () => {
    const delivery: Delivery = { nodeId: "out", files: [], bytes: 0 };
    expect(renamedNote(delivery)).toBe("");
    expect(renamedNote({ ...delivery, renamed: 1 })).toBe("1 file got a number because its name was taken.");
    expect(renamedNote({ ...delivery, renamed: 3 })).toBe("3 files got a number because their names were taken.");
  });
});
