import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { WorkerClient } from "#/worker-client";

const started: FakeWorker[] = [];

class FakeWorker extends EventTarget {
  readonly posted: number[] = [];
  terminated = false;

  constructor() {
    super();
    started.push(this);
  }

  postMessage({ id }: { id: number }) {
    this.posted.push(id);
  }

  terminate() {
    this.terminated = true;
  }

  answer(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

describe("the element's worker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is replaced once it could not load a codec, and takes the runs still going along", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const client = new WorkerClient();
    const pipeline = { nodes: [], connections: [] };
    const first = client.run(pipeline, [], () => {});
    const second = client.run(pipeline, [], () => {});

    started[0]?.answer({ type: "failed", id: 0, code: "processing_failed", message: "Not loaded.", stale: true });

    await expect(first).rejects.toThrow("Not loaded.");
    expect(started.map((worker) => [worker.terminated, worker.posted])).toEqual([
      [true, [0, 1]],
      [false, [1]],
    ]);
    started[1]?.answer({ type: "done", id: 1, files: [] });
    expect(await second).toEqual([]);
    client.dispose();
  });
});
