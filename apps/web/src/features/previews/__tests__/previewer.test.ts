import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PREVIEW_STUCK_MS } from "#/features/previews/constants";
import { createPreviewer } from "#/features/previews/previewer";

/** A worker that never answers, and crashes when the test says so. */
class FakeWorker extends EventTarget {
  readonly posted: { type: string; requestId: number; key?: string }[] = [];
  terminated = false;

  postMessage(message: { type: string; requestId: number }) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  /** Answers the last request of a type. */
  answer(type: string, response: Record<string, unknown> = {}) {
    const requestId = this.posted.findLast((message) => message.type === type)?.requestId;
    this.dispatchEvent(new MessageEvent("message", { data: { type, requestId, ...response } }));
  }

  /** Fires an error event the way a crashed worker does: cancelable, with a possibly empty message. */
  crash(message = "") {
    this.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message }));
  }
}

describe("previewer", () => {
  it("rejects every waiting request when its worker crashes, and later ones too", async () => {
    const worker = new FakeWorker();
    const previewer = createPreviewer(() => worker as unknown as Worker);
    const sample = previewer.setSample(new Blob(["x"]), "a.jpg");
    const render = previewer.render({ nodes: [], connections: [] });
    worker.crash("Out of memory");
    await expect(sample).rejects.toThrow("Out of memory");
    await expect(render).rejects.toThrow("Out of memory");
    await expect(previewer.render({ nodes: [], connections: [] })).rejects.toThrow("Out of memory");
    expect(previewer.failed).toBe(true);
  });

  it("explains a crash that comes without a message", async () => {
    const worker = new FakeWorker();
    const previewer = createPreviewer(() => worker as unknown as Worker);
    const sample = previewer.setSample(new Blob(["x"]), "a.jpg");
    worker.crash();
    await expect(sample).rejects.toThrow("The preview stopped. Choose the sample again to retry.");
  });
});

/** A previewer holding a sample, with the workers it started. */
async function holding(edge: number | null) {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  const previewer = createPreviewer(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  const sample = previewer.setSample(new Blob(["x"]), "a.jpg", { edge });
  workers[0].answer("sample");
  await sample;
  return { previewer, workers };
}

describe("a full-size render replaced during a long encode", () => {
  const EMPTY = { nodes: [], connections: [] };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves to a new worker, which gets the sample and only the newest render", async () => {
    const { previewer, workers } = await holding(null);
    const older = previewer.render(EMPTY);
    const newer = previewer.render(EMPTY);
    expect(await older).toBeNull();
    vi.advanceTimersByTime(PREVIEW_STUCK_MS);
    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].posted.map((message) => message.type)).toEqual(["sample", "render"]);
    // The same key, so what the page knows about the sample's previews still holds.
    expect(workers[1].posted[0].key).toBe(workers[0].posted[0].key);
    workers[1].answer("render", { nodes: [] });
    expect(await newer).toEqual([]);
  });

  it("keeps a worker that still answers, and every worker of small previews", async () => {
    const full = await holding(null);
    void full.previewer.render(EMPTY);
    void full.previewer.render(EMPTY);
    full.workers[0].answer("ping");
    await vi.advanceTimersByTimeAsync(PREVIEW_STUCK_MS * 2);
    expect(full.workers).toHaveLength(1);

    const small = await holding(1024);
    void small.previewer.render(EMPTY);
    void small.previewer.render(EMPTY);
    await vi.advanceTimersByTimeAsync(PREVIEW_STUCK_MS * 2);
    expect(small.workers).toHaveLength(1);
  });
});

describe("a worker that could not load a codec", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is replaced before the next render, which gets the sample again", async () => {
    const { previewer, workers } = await holding(1024);
    const first = previewer.render({ nodes: [], connections: [] });
    workers[0].answer("render", { nodes: [], stale: true });
    await first;
    expect(workers).toHaveLength(1);

    const second = previewer.render({ nodes: [], connections: [] });
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].posted.map((message) => message.type)).toEqual(["sample", "render"]);
    workers[1].answer("render", { nodes: [] });
    expect(await second).toEqual([]);
  });
});
