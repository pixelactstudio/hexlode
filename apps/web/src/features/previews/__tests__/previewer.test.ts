import { describe, expect, it } from "vite-plus/test";

import { createPreviewer } from "#/features/previews/previewer";

/** A worker that never answers, and crashes when the test says so. */
function fakeWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    posted: [] as unknown[],
    terminated: false,
    postMessage(message: unknown) {
      worker.posted.push(message);
    },
    terminate() {
      worker.terminated = true;
    },
    crash(message = "") {
      worker.onerror?.({ message, preventDefault() {} } as ErrorEvent);
    },
  };
  return worker;
}

describe("previewer", () => {
  it("rejects every waiting request when its worker crashes, and later ones too", async () => {
    const worker = fakeWorker();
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
    const worker = fakeWorker();
    const previewer = createPreviewer(() => worker as unknown as Worker);
    const sample = previewer.setSample(new Blob(["x"]), "a.jpg");
    worker.crash();
    await expect(sample).rejects.toThrow("The preview stopped. Choose the sample again to retry.");
  });
});
