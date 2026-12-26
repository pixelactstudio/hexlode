import { describe, expect, it } from "vite-plus/test";

import { createRunStats, nodeProgress, timeShares } from "#/features/runs/run-stats";

/** A scheduler the test runs by hand, standing in for the next animation frame. */
function manualFrames() {
  let pending: (() => void) | null = null;
  return {
    schedule(flush: () => void) {
      pending = flush;
      return () => {
        pending = null;
      };
    },
    next() {
      const flush = pending;
      pending = null;
      flush?.();
    },
    get waiting() {
      return pending !== null;
    },
  };
}

describe("run stats", () => {
  it("counts per node, keeping skipped apart from failed", () => {
    const stats = createRunStats();
    stats.apply({ type: "run-started", runId: "r", itemCount: 3 });
    stats.apply({
      type: "node-item",
      nodeId: "a",
      source: 0,
      status: "processed",
      bytesIn: 100,
      bytesOut: 40,
      ms: 5,
    });
    stats.apply({ type: "node-item", nodeId: "a", source: 1, status: "skipped", ms: 0 });
    stats.apply({
      type: "node-item",
      nodeId: "a",
      source: 2,
      status: "failed",
      ms: 1,
      error: "Corrupt",
    });
    stats.apply({
      type: "node-item",
      nodeId: "a",
      source: 3,
      status: "cached",
      bytesIn: 10,
      bytesOut: 5,
      ms: 0,
    });
    expect(stats.snapshot().nodes.a).toEqual({
      processed: 1,
      cached: 1,
      skipped: 1,
      failed: 1,
      bytesIn: 110,
      bytesOut: 45,
      ms: 6,
      warnings: 0,
    });
  });

  it("lists each kind of failed item once, also from combining nodes", () => {
    const stats = createRunStats();
    stats.apply({ type: "run-started", runId: "r", itemCount: 2 });
    const failed = { type: "node-item", nodeId: "a", status: "failed", ms: 0, error: "Corrupt" } as const;
    stats.apply({ ...failed, source: 0, code: "decode_error" });
    stats.apply({ ...failed, source: 1, code: "decode_error" });
    stats.apply({ ...failed, code: "range_error" });
    expect(stats.snapshot().failureCodes).toEqual(["decode_error", "range_error"]);
  });

  it("ignores recomputed steps so items are not counted twice", () => {
    const stats = createRunStats();
    stats.apply({ type: "node-item", nodeId: "a", status: "cached", ms: 0 });
    stats.apply({ type: "node-item", nodeId: "a", status: "processed", ms: 3, recomputed: true });
    expect(stats.snapshot().nodes.a).toMatchObject({ processed: 0, cached: 1, ms: 3 });
  });

  it("labels connections with item count, formats and size saved", () => {
    const stats = createRunStats();
    stats.apply({
      type: "connection-item",
      connectionId: "c",
      format: "png",
      bytes: 60,
      sourceBytes: 100,
    });
    stats.apply({
      type: "connection-item",
      connectionId: "c",
      format: "webp",
      bytes: 20,
      sourceBytes: 100,
    });
    expect(stats.snapshot().connections.c).toMatchObject({
      items: 2,
      formats: ["png", "webp"],
      bytes: 80,
      sourceBytes: 200,
    });
  });

  it("builds a row per source file from the Output node", () => {
    const stats = createRunStats({ outputNodeId: "out" });
    stats.apply({
      type: "node-item",
      nodeId: "convert",
      source: 0,
      status: "processed",
      ms: 1,
      bytesOut: 50,
    });
    stats.apply({
      type: "node-item",
      nodeId: "out",
      source: 0,
      status: "processed",
      ms: 1,
      bytesIn: 50,
      bytesOut: 50,
    });
    stats.apply({
      type: "node-item",
      nodeId: "convert",
      source: 1,
      status: "failed",
      ms: 1,
      error: "Bad data",
    });
    stats.apply({
      type: "node-warning",
      nodeId: "convert",
      source: 2,
      warning: { code: "metadata_dropped", message: "QOI cannot keep EXIF." },
    });
    expect(stats.snapshot().sources[2]).toEqual({
      status: "pending",
      warnings: ["QOI cannot keep EXIF."],
    });
    stats.apply({ type: "item-finished", index: 2 });
    expect(stats.snapshot().sources[2].status).toBe("skipped");
    stats.apply({
      type: "node-warning",
      nodeId: "convert",
      source: 0,
      warning: { code: "metadata_dropped", message: "QOI cannot keep EXIF." },
    });
    expect(stats.snapshot().sources).toMatchObject({
      0: { status: "done", outputBytes: 50, warnings: ["QOI cannot keep EXIF."] },
      1: { status: "failed", error: "Bad data", warnings: [] },
    });
    expect(stats.snapshot().warningCodes).toEqual(["metadata_dropped"]);
    expect(stats.snapshot().nodes.convert.warnings).toBe(2);
  });

  it("keeps records and deliveries, and tells subscribers once per frame", () => {
    const frames = manualFrames();
    const stats = createRunStats({ schedule: frames.schedule });
    let changes = 0;
    stats.subscribe(() => {
      changes += 1;
    });
    stats.apply({
      type: "node-record",
      nodeId: "inspect",
      source: 0,
      record: { name: "a.jpg", fields: { width: 1 } },
    });
    stats.apply({
      type: "delivery-ready",
      nodeId: "out",
      delivery: { nodeId: "out", files: [], bytes: 0 },
    });
    stats.apply({ type: "item-finished", index: 0 });
    stats.apply({ type: "run-finished", runId: "r", status: "complete", ms: 10 });
    expect(changes).toBe(0);
    frames.next();
    expect(changes).toBe(1);
    const snapshot = stats.snapshot();
    expect(snapshot.records.inspect).toHaveLength(1);
    expect(snapshot.deliveries.out.nodeId).toBe("out");
    expect(snapshot.finishedItems).toBe(1);
    expect(snapshot.status).toBe("complete");
  });

  it("turns thousands of events into one snapshot per frame, sharing what did not change", () => {
    const frames = manualFrames();
    const stats = createRunStats({ outputNodeId: "out", schedule: frames.schedule });
    const snapshots: ReturnType<typeof stats.snapshot>[] = [];
    stats.subscribe(() => snapshots.push(stats.snapshot()));
    const items = 3000;
    stats.apply({ type: "run-started", runId: "r", itemCount: items });
    for (let index = 0; index < items; index += 1) {
      stats.apply({
        type: "node-item",
        nodeId: "out",
        source: index,
        status: "processed",
        ms: 1,
        bytesOut: 10,
      });
      stats.apply({ type: "item-finished", index });
    }
    expect(snapshots).toHaveLength(0);
    frames.next();
    expect(snapshots).toHaveLength(1);
    expect(frames.waiting).toBe(false);
    const [first] = snapshots;
    expect(first.finishedItems).toBe(items);
    expect(first.nodes.out).toMatchObject({ processed: items, bytesOut: items * 10 });
    expect(first.sources[items - 1]).toEqual({
      status: "done",
      outputBytes: 10,
      outputs: { out: 10 },
      warnings: [],
    });

    // One more event changes the Output node and one row; everything else is the same object.
    stats.apply({
      type: "node-warning",
      nodeId: "convert",
      source: 5,
      warning: { code: "metadata_dropped", message: "QOI cannot keep EXIF." },
    });
    frames.next();
    const second = stats.snapshot();
    expect(snapshots).toHaveLength(2);
    expect(second).not.toBe(first);
    expect(second.nodes.out).toBe(first.nodes.out);
    expect(second.sources[4]).toBe(first.sources[4]);
    expect(second.sources[5]).not.toBe(first.sources[5]);
    expect(second.sources[5].warnings).toEqual(["QOI cannot keep EXIF."]);
    expect(first.sources[5].warnings).toEqual([]);
    expect(second.connections).toBe(first.connections);
    expect(stats.snapshot()).toBe(second);
  });

  it("publishes at once on flush, and a reset empties the snapshot", () => {
    const frames = manualFrames();
    const stats = createRunStats({ schedule: frames.schedule });
    let changes = 0;
    stats.subscribe(() => {
      changes += 1;
    });
    stats.apply({ type: "run-started", runId: "r", itemCount: 1 });
    stats.flush();
    expect(changes).toBe(1);
    expect(frames.waiting).toBe(false);
    stats.flush();
    expect(changes).toBe(1);
    stats.reset();
    expect(changes).toBe(2);
    expect(stats.snapshot()).toMatchObject({ status: "idle", itemCount: 0, sources: {} });
  });

  it("keys rows by source key once the run says which file each index is", () => {
    const stats = createRunStats({ outputNodeId: "out" });
    stats.setSourceKeys(["key-a", "key-b"]);
    stats.apply({ type: "run-started", runId: "r", itemCount: 2 });
    stats.apply({ type: "node-item", nodeId: "out", source: 1, status: "processed", ms: 1 });
    stats.apply({ type: "item-finished", index: 0 });
    expect(stats.snapshot().sources).toEqual({
      "key-a": { status: "skipped", warnings: [] },
      "key-b": { status: "done", outputBytes: 0, outputs: { out: 0 }, warnings: [] },
    });
  });

  it("measures how fast items pass along each connection", () => {
    let time = 0;
    const stats = createRunStats({ now: () => time });
    const pass = (connectionId: string) => stats.apply({ type: "connection-item", connectionId, format: "png" });
    stats.apply({ type: "run-started", runId: "r", itemCount: 10 });
    for (let index = 0; index < 5; index += 1) {
      time = index * 250;
      pass("busy");
    }
    time = 2000;
    pass("quiet");
    expect(stats.snapshot().connections.busy).toMatchObject({ items: 5, rate: 4 });
    // One item says nothing about a rate yet.
    expect(stats.snapshot().connections.quiet).toMatchObject({ items: 1, rate: 0 });
    // The rate follows recent items, so a connection that slows down shows it.
    for (let index = 1; index <= 20; index += 1) {
      time = 2000 + index * 1000;
      pass("busy");
    }
    expect(stats.snapshot().connections.busy.rate).toBeCloseTo(1, 5);
    // A connection without items has no stats, so the canvas leaves it still.
    expect(stats.snapshot().connections.idle).toBeUndefined();
  });

  it("gives each node its share of the time the nodes took", () => {
    const stats = createRunStats();
    stats.apply({ type: "run-started", runId: "r", itemCount: 2 });
    for (const [nodeId, ms] of [
      ["resize", 30],
      ["convert", 60],
      ["resize", 10],
      ["out", 0],
    ] as const) {
      stats.apply({ type: "node-item", nodeId, source: 0, status: "processed", ms });
    }
    const shares = timeShares(stats.snapshot());
    expect(shares).toEqual({ resize: 0.4, convert: 0.6, out: 0 });
    // The same snapshot gives the same object, so components can compare it cheaply.
    expect(timeShares(stats.snapshot())).toBe(shares);
    expect(timeShares(createRunStats().snapshot())).toEqual({});
  });

  it("tells how far each node is, against the items still to come", () => {
    const stats = createRunStats();
    expect(nodeProgress(stats.snapshot(), "resize")).toBe(0);
    stats.apply({ type: "run-started", runId: "r", itemCount: 4 });
    stats.apply({ type: "node-item", nodeId: "resize", source: 0, status: "processed", ms: 1 });
    stats.apply({ type: "node-item", nodeId: "resize", source: 1, status: "failed", ms: 1 });
    stats.apply({ type: "item-finished", index: 0 });
    stats.apply({ type: "item-finished", index: 1 });
    // Two items settled here and two sources are still running.
    expect(nodeProgress(stats.snapshot(), "resize")).toBe(0.5);
    // A node no item reached yet has not started.
    expect(nodeProgress(stats.snapshot(), "webp")).toBe(0);
    stats.apply({ type: "node-item", nodeId: "resize", source: 2, status: "skipped", ms: 0 });
    stats.apply({ type: "item-finished", index: 2 });
    expect(nodeProgress(stats.snapshot(), "resize")).toBe(0.75);
    stats.apply({ type: "run-finished", runId: "r", status: "complete", ms: 9 });
    expect(nodeProgress(stats.snapshot(), "resize")).toBe(1);
    expect(nodeProgress(stats.snapshot(), "webp")).toBe(0);
  });

  it("keeps what each Output node saved per source, and where its files are in the delivery", () => {
    const stats = createRunStats();
    stats.setOutputNodes(["web", "print"]);
    stats.setSourceKeys(["a", "b", "c"]);
    stats.apply({ type: "run-started", runId: "r", itemCount: 3 });
    const saved = (nodeId: string, source: number, bytesOut: number) =>
      stats.apply({ type: "node-item", nodeId, source, status: "processed", ms: 1, bytesOut });
    saved("web", 0, 30);
    saved("print", 0, 70);
    saved("web", 1, 20);
    saved("web", 1, 5);
    stats.apply({
      type: "node-item",
      nodeId: "resize",
      source: 2,
      status: "failed",
      ms: 1,
      error: "Too large",
    });
    for (const index of [0, 1, 2]) stats.apply({ type: "item-finished", index });
    stats.apply({
      type: "delivery-ready",
      nodeId: "web",
      delivery: {
        nodeId: "web",
        bytes: 55,
        files: [
          { name: "b.png", size: 20, source: 1 },
          { name: "a.png", size: 30, source: 0 },
          { name: "b-small.png", size: 5, source: 1 },
          { name: "sheet.png", size: 99 },
        ],
      },
    });
    const { sources } = stats.snapshot();
    expect(sources.a).toMatchObject({
      status: "done",
      outputBytes: 100,
      outputs: { web: 30, print: 70 },
      files: { web: [1] },
    });
    expect(sources.b).toMatchObject({ outputs: { web: 25 }, files: { web: [0, 2] } });
    expect(sources.c).toMatchObject({ status: "failed", error: "Too large" });
    expect(sources.c.outputs).toBeUndefined();
  });
});
