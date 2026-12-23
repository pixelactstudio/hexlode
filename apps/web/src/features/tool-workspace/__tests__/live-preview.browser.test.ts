import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { loadImageItem } from "@hexlode/core/images";
import { fixtureBytes, run } from "@hexlode/core/testing";
import { QUICK_TOOL_DEFINITIONS, quickToolPipeline } from "#/features/quick-tools/tools";
import { createLivePreview } from "#/features/tool-workspace/live-preview";

const createWorker = () => new Worker(new URL("../../previews/preview.worker.ts", import.meta.url), { type: "module" });

type Live = ReturnType<typeof createLivePreview>;

function settled(live: Live) {
  return new Promise<void>((resolve) => {
    const stop = live.subscribe(() => {
      if (live.getState().working) return;
      stop();
      resolve();
    });
  });
}

const compress = (quality: number) =>
  quickToolPipeline("compress", { ...QUICK_TOOL_DEFINITIONS.compress.defaults, quality });

async function requestFor(name: string, quality: number) {
  const bytes = await fixtureBytes(name);
  const { meta } = await loadImageItem(bytes, name);
  return {
    key: name,
    file: new Blob([bytes]),
    meta,
    pipeline: compress(quality),
    outputNodeId: "output",
    imageNodeId: "output",
  };
}

describe("a live preview", () => {
  it("shows the size a run saves, and follows a changed setting", async () => {
    const live = createLivePreview({ registry: productRegistry, createWorker });
    // Large enough that both qualities save a smaller file; Compress keeps an image that would grow.
    const request = await requestFor("photo-dawn.webp", 60);
    const sizes: (number | undefined)[] = [];
    for (const quality of [60, 10]) {
      const done = settled(live);
      live.show({ ...request, pipeline: compress(quality) });
      await done;
      const { facts, image, error } = live.getState();
      expect(error).toBeNull();
      expect(image).toMatch(/^blob:/);
      const saved = (await run(compress(quality), ["photo-dawn.webp"])).files("output")[0].bytes.byteLength;
      expect(facts).toEqual({ format: "webp", width: 720, height: 480, size: saved, approximate: false });
      sizes.push(facts?.size);
    }
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
    live.dispose();
  });

  it("keeps the last picture while a change renders, and drops it for another image", async () => {
    const live = createLivePreview({ registry: productRegistry, createWorker });
    const request = await requestFor("photo.jpg", 60);
    const first = settled(live);
    live.show(request);
    await first;
    const { image } = live.getState();
    const second = settled(live);
    live.show({ ...request, pipeline: compress(20) });
    expect(live.getState()).toMatchObject({ working: true, image });
    await second;
    live.show(await requestFor("plain.jpg", 20));
    expect(live.getState()).toMatchObject({ key: "plain.jpg", working: true, facts: null });
    expect(live.getState().image).toBeUndefined();
    live.dispose();
  });

  it("says why a file cannot be previewed and recovers with the next one", async () => {
    const live = createLivePreview({ registry: productRegistry, createWorker });
    const request = await requestFor("photo.jpg", 60);
    const failed = settled(live);
    live.show({ ...request, key: "broken", file: new Blob(["not an image"]) });
    await failed;
    expect(live.getState().facts).toBeNull();
    expect(live.getState().error).toBeTruthy();
    const next = settled(live);
    live.show(request);
    await next;
    expect(live.getState()).toMatchObject({ key: "photo.jpg", error: null, facts: { format: "jpeg" } });
    live.dispose();
  });
});
