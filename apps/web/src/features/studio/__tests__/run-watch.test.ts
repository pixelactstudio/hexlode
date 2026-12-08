import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { RunEvent } from "@hexlode/core/engine";
import { createRunStats } from "#/features/runs/run-stats";
import { createRunWatch, flowDots } from "#/features/studio/run-watch";

/** A run controller stand-in: run events in, the controller's running flag and stats out. */
function fakeRuns() {
  let clock = 0;
  const stats = createRunStats({ now: () => clock });
  const listeners = new Set<() => void>();
  let state = { running: false, stats: stats.snapshot() };
  const publish = () => {
    stats.flush();
    state = { ...state, stats: stats.snapshot() };
    for (const listener of listeners) listener();
  };
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply(...events: RunEvent[]) {
      for (const event of events) {
        if (event.type === "run-started") state = { ...state, running: true };
        if (event.type === "run-finished") state = { ...state, running: false };
        stats.apply(event);
      }
      publish();
    },
    setClock(ms: number) {
      clock = ms;
    },
  };
}

const item = (connectionId: string): RunEvent => ({
  type: "connection-item",
  connectionId,
  format: "jpeg",
});
const processed = (nodeId: string, ms: number, source = 0): RunEvent => ({
  type: "node-item",
  nodeId,
  source,
  status: "processed",
  ms,
});

describe("createRunWatch", () => {
  let now = 0;
  beforeEach(() => {
    now = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("animates only the connections items pass through, and stops once they go quiet", () => {
    const runs = fakeRuns();
    const watch = createRunWatch(runs, { now: () => now, quietMs: 1000, tickMs: 100 });
    const changes = vi.fn();
    watch.subscribe(changes);
    runs.apply({ type: "run-started", runId: "r", itemCount: 4 });
    runs.setClock(0);
    runs.apply(item("a"));
    runs.setClock(250);
    now = 250;
    runs.apply(item("a"));
    expect(watch.connection("a")).toMatchObject({ active: true, items: 2, rate: 4 });
    expect(watch.connection("b")).toMatchObject({ active: false, items: 0 });

    now = 1100;
    vi.advanceTimersByTime(100);
    expect(watch.connection("a").active).toBe(true);
    now = 1300;
    vi.advanceTimersByTime(100);
    expect(watch.connection("a")).toMatchObject({ active: false, items: 2 });
    expect(changes).toHaveBeenCalled();
    watch.dispose();
  });

  it("keeps the same object for a connection or node that did not change", () => {
    const runs = fakeRuns();
    const watch = createRunWatch(runs, { now: () => now });
    runs.apply({ type: "run-started", runId: "r", itemCount: 2 }, item("a"), item("b"));
    const before = { a: watch.connection("a"), node: watch.node("resize") };
    runs.apply(item("b"));
    expect(watch.connection("a")).toBe(before.a);
    expect(watch.node("resize")).toBe(before.node);
    expect(watch.connection("b")).not.toBe(before.a);
    watch.dispose();
  });

  it("gives each node its progress while running and its share of the time after", () => {
    const runs = fakeRuns();
    const watch = createRunWatch(runs, { now: () => now });
    runs.apply(
      { type: "run-started", runId: "r", itemCount: 4 },
      processed("resize", 300, 0),
      processed("convert", 100, 0),
      { type: "item-finished", index: 0 },
    );
    // One of four items is through resize, three are still to come.
    expect(watch.node("resize")).toMatchObject({ running: true, progress: 0.25, done: 1 });
    expect(watch.node("resize").share).toBeNull();
    runs.apply(processed("resize", 300, 1), {
      type: "run-finished",
      runId: "r",
      status: "cancelled",
      ms: 9,
    });
    expect(watch.node("resize")).toMatchObject({
      running: false,
      progress: 1,
      done: 2,
      share: 6 / 7,
    });
    expect(watch.node("convert").share).toBeCloseTo(1 / 7);
    expect(watch.connection("a").active).toBe(false);
    watch.dispose();
  });
});

describe("flowDots", () => {
  it("sends more dots, faster, as more items pass", () => {
    expect(flowDots(0.5)).toEqual({ seconds: 3, count: 1 });
    expect(flowDots(4)).toEqual({ seconds: 1.5, count: 2 });
    expect(flowDots(40)).toEqual({ seconds: 0.8, count: 4 });
  });
});
