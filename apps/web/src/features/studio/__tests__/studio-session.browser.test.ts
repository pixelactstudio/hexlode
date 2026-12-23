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
      const worker = new EventTarget();
      return Object.assign(worker, {
        postMessage(message: { type: string; requestId: number; name: string }) {
          if (message.type === "sample") previews.samples.push(message.name);
          const data =
            message.type === "sample"
              ? { type: "sample", requestId: message.requestId, error: "Not a sample." }
              : { type: "render", requestId: message.requestId, nodes: [] };
          queueMicrotask(() => worker.dispatchEvent(new MessageEvent("message", { data })));
        },
        terminate() {},
      }) as unknown as Worker;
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

/** A turn, then a resize to test changing. */
const turnThenResize = (percent: number) =>
  chain(["rotate", { rotate: 90 }], ["resize", { mode: "percent", percent }]);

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

  it("keeps the images of nodes a change does not reach, and replaces the others", async () => {
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: turnThenResize(50) });
    await runs.addFiles([await photo("a.jpg")]);
    await vi.waitFor(() => expect(session?.getPreviews().nodes["resize-2"]?.width).toBe(16), { timeout: 15_000 });
    await vi.waitFor(() => expect(session?.getPreviews().updating.size).toBe(0), { timeout: 15_000 });
    const before = session.getPreviews().nodes;
    store.updateSettings("resize-2", { mode: "percent", percent: 25 });
    await vi.waitFor(() => expect(session?.getPreviews().nodes["resize-2"]?.width).toBe(8), { timeout: 15_000 });
    const after = session.getPreviews().nodes;
    expect(after["rotate-1"]).toBe(before["rotate-1"]);
    expect(after["files-0"]).toBe(before["files-0"]);
    expect(after["resize-2"].thumbnail).not.toBe(before["resize-2"].thumbnail);
  });

  it("previews while changes keep coming, before the last one", async () => {
    session = createStudioSession(productRegistry);
    const { store, runs } = session;
    store.load({ name: "Test", pipeline: chain(["resize", { mode: "percent", percent: 100 }]) });
    await runs.addFiles([await photo("a.jpg")]);
    await vi.waitFor(() => expect(session?.getPreviews().nodes["resize-1"]?.width).toBe(48), { timeout: 15_000 });
    const widths = new Set<number | undefined>();
    session.subscribePreviews(() => widths.add(session?.getPreviews().nodes["resize-1"]?.width));
    // Faster than the run controller's delay, as a dragged slider changes.
    let percent = 100;
    await vi.waitFor(
      () => {
        percent = percent > 20 ? percent - 1 : 100;
        store.updateSettings("resize-1", { mode: "percent", percent });
        expect(widths.size).toBeGreaterThan(2);
      },
      { timeout: 15_000, interval: PREVIEW_DEBOUNCE_MS / 5 },
    );
  });
});
