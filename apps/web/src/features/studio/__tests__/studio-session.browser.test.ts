import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { chain, decodeFile, fixtureBytes, unzip } from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";
import type * as EngineRuntimeModule from "#/features/runs/engine-runtime";
import { PREVIEW_DEBOUNCE_MS } from "#/features/studio/constants";
import { createStudioSession, type StudioSession } from "#/features/studio/studio-session";

/** When set, the preview worker is a stand-in that refuses every sample, counting them. */
const previews = vi.hoisted(() => ({ refuse: false, samples: [] as string[] }));

vi.mock("#/features/runs/engine-runtime", async (importOriginal) => {
  const original = await importOriginal<typeof EngineRuntimeModule>();
  return {
    ...original,
    createPreviewWorker: () => {
      if (!previews.refuse) return original.createPreviewWorker();
      const worker = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        onerror: null,
        postMessage(message: { type: string; requestId: number; name: string }) {
          if (message.type === "sample") previews.samples.push(message.name);
          const data =
            message.type === "sample"
              ? { type: "sample", requestId: message.requestId, error: "Not a sample." }
              : { type: "render", requestId: message.requestId, nodes: [] };
          queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
        },
        terminate() {},
      };
      return worker as unknown as Worker;
    },
  };
});

let session: StudioSession | undefined;

afterEach(() => {
  session?.dispose();
  session = undefined;
  previews.refuse = false;
  previews.samples = [];
});

async function photo(name: string) {
  const bytes = await fixtureBytes("photo.jpg");
  return { file: new File([bytes], name), relativePath: name };
}

describe("studio session", () => {
  it("runs the pipeline as edited, even right after an edit", async () => {
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: chain(["convert", { format: "png" }]) });
    const bytes = await fixtureBytes("photo.jpg");
    await runs.addFiles([{ file: new File([bytes], "photo.jpg"), relativePath: "photo.jpg" }]);
    await vi.waitFor(() => expect(runs.getState().sources).toHaveLength(1));
    store.updateSettings("convert-1", { format: "webp" });
    const result = await session.start();
    expect(result?.status).toBe("complete");
    const [entry] = await unzip(result?.deliveries[0].archive as Blob);
    expect(entry.name).toBe("photo.webp");
    expect(await decodeFile(entry.bytes)).toMatchObject({ format: "webp", width: 48, height: 32 });
  });

  it("neither previews nor prepares again when nodes are only moved", async () => {
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: chain(["convert", { format: "png" }]) });
    await session.sync();
    const sent = vi.spyOn(runs, "setPipeline");
    const before = store.getState().pipeline;
    store.moveNodes({ "convert-1": { x: 400, y: 300 } });
    store.commitMove(before);
    await new Promise((resolve) => setTimeout(resolve, PREVIEW_DEBOUNCE_MS * 2));
    await session.sync();
    expect(sent).not.toHaveBeenCalled();
    store.updateSettings("convert-1", { format: "webp" });
    await session.sync();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("tries a sample that fails once, and moves on when its file is removed", async () => {
    previews.refuse = true;
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: chain(["convert", { format: "png" }]) });
    await session.sync();
    await runs.addFiles([await photo("a.jpg")]);
    await vi.waitFor(() => expect(session?.getPreviews().error).toBe("Not a sample."), {
      timeout: 15_000,
    });
    // More files and edits notify the session many times; the failed sample is not tried again.
    await runs.addFiles([await photo("b.jpg")]);
    store.updateSettings("convert-1", { format: "webp" });
    await session.sync();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(previews.samples).toEqual(["a.jpg"]);
    await runs.removeFile("a.jpg");
    await vi.waitFor(() => expect(previews.samples).toEqual(["a.jpg", "b.jpg"]), {
      timeout: 15_000,
    });
  });

  it("clears the sample when its file is removed", async () => {
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: chain(["convert", { format: "png" }]) });
    await session.sync();
    await runs.addFiles([await photo("a.jpg")]);
    await vi.waitFor(() => expect(session?.getPreviews().sampleFile?.name).toBe("a.jpg"), {
      timeout: 15_000,
    });
    await runs.removeFile("a.jpg");
    expect(session.getPreviews()).toMatchObject({ sample: null, sampleFile: null, nodes: {} });
  });
});
