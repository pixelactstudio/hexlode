import { describe, expect, it } from "vite-plus/test";

import { createPreviewer } from "#/features/previews/previewer";

/** A worker that never answers, and crashes when the test says so. */
class FakeWorker extends EventTarget {
  readonly posted: unknown[] = [];
  terminated = false;

  postMessage(message: unknown) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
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
