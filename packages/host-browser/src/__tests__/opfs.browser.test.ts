import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { appDirectory, directoryAt, listNames, writeFile } from "#/opfs/files";
import { encodeRecord } from "#/opfs/record-file";
import { createOpfsOutputSink, createOpfsOutputStore, createOpfsSpillStore } from "#/opfs/run-stores";
import { createOpfsStepCache, createStepCacheIndex, STEP_CACHE_PATH } from "#/opfs/step-cache";
import type { StepCacheEntry } from "@hexlode/core/engine";

const entry = (nodeType: string): StepCacheEntry => ({
  nodeType,
  outputs: [
    {
      port: "out",
      key: `${nodeType}-out`,
      meta: { kind: "image", format: "png", name: "a.png", source: { size: 1, format: "png" } },
      reusesInput: false,
    },
  ],
});

async function freshRoot() {
  const root = await appDirectory();
  for (const name of await listNames(root)) await root.removeEntry(name, { recursive: true });
  return root;
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

async function textIn(folder: FileSystemDirectoryHandle, name: string) {
  const handle = await folder.getFileHandle(name);
  return (await handle.getFile()).text();
}

describe("delivering into a folder", () => {
  it("numbers a new file whose name is taken and never replaces one, in a subfolder too", async () => {
    const root = await freshRoot();
    const chosen = await root.getDirectoryHandle("chosen", { create: true });
    const sizes = await chosen.getDirectoryHandle("sizes", { create: true });
    await chosen.getDirectoryHandle("icons", { create: true });
    await writeFile(chosen, "photo.jpg", [bytesOf("original")]);
    await writeFile(chosen, "photo-1.jpg", [bytesOf("earlier copy")]);
    await writeFile(sizes, "photo.jpg", [bytesOf("small original")]);
    const store = createOpfsOutputStore(root, "run", { folders: new Map([["out", chosen]]) });
    const sink = createOpfsOutputSink(root, "run", store.record);
    const outputs = ["photo.jpg", "sizes/photo.jpg", "photo.jpg", "other.jpg", "icons"];
    for (const [source, name] of outputs.entries()) await sink.write("out", name, bytesOf(`new ${source}`), source);

    const delivery = await store.deliver("out");

    expect(await textIn(chosen, "photo.jpg")).toBe("original");
    expect(await textIn(chosen, "photo-1.jpg")).toBe("earlier copy");
    expect(await textIn(sizes, "photo.jpg")).toBe("small original");
    // The second photo.jpg of the run was already numbered in the run, and that name was taken too.
    expect(delivery.files.map((file) => file.name)).toEqual([
      "photo-2.jpg",
      "sizes/photo-1.jpg",
      "photo-2-1.jpg",
      "other.jpg",
      "icons-1",
    ]);
    expect(await textIn(chosen, "photo-2.jpg")).toBe("new 0");
    expect(await textIn(sizes, "photo-1.jpg")).toBe("new 1");
    expect(await textIn(chosen, "photo-2-1.jpg")).toBe("new 2");
    expect(await textIn(chosen, "other.jpg")).toBe("new 3");
    expect(await textIn(chosen, "icons-1")).toBe("new 4");
    expect(delivery.renamed).toBe(4);
  });
});

describe("OPFS step cache", () => {
  beforeEach(async () => {
    await freshRoot();
  });

  it("stores results and loads their payloads back", async () => {
    const root = await appDirectory();
    const index = await createStepCacheIndex(root, 10_000);
    const cache = createOpfsStepCache(root, index);
    const payload = {
      pixels: { data: Uint8ClampedArray.from([1, 2, 3, 4]), width: 1, height: 1 },
      note: "x",
    };
    await cache.store("k1", entry("resize"), [payload]);
    expect(await cache.lookup("k1")).toEqual(entry("resize"));
    const loaded = (await cache.load("k1", 0)) as typeof payload;
    expect(loaded.pixels.data).toBeInstanceOf(Uint8ClampedArray);
    expect(Array.from(loaded.pixels.data)).toEqual([1, 2, 3, 4]);
    expect(loaded.note).toBe("x");
    expect(await cache.lookup("missing")).toBeUndefined();
  });

  it("stores large raw results only when making them again takes longer than storing them", async () => {
    const root = await appDirectory();
    const cache = createOpfsStepCache(root, await createStepCacheIndex(root, 10_000));
    // 18 megapixels: a watermark on a stored image is cheap to repeat, a blur of a photo is not.
    const bytes = 18_000_000 * 4;
    expect(cache.keeps?.(bytes, 110)).toBe(false);
    expect(cache.keeps?.(bytes, 1_000)).toBe(true);
    expect(cache.keeps?.(10_000, 0)).toBe(true);
  });

  it("deletes the least recently used results over budget and remembers the rest", async () => {
    const root = await appDirectory();
    const index = await createStepCacheIndex(root, 2_600);
    const cache = createOpfsStepCache(root, index);
    const payload = { bytes: new Uint8Array(1_000) };
    await cache.store("a", entry("a"), [payload]);
    await cache.store("b", entry("b"), [payload]);
    await cache.lookup("a");
    await cache.store("c", entry("c"), [payload]);
    expect(await cache.lookup("b")).toBeUndefined();
    expect(await cache.lookup("a")).toBeDefined();
    expect(await cache.lookup("c")).toBeDefined();
    expect(index.usedBytes()).toBeLessThanOrEqual(2_600);
    await index.persist();
    const reloaded = await createStepCacheIndex(root, 2_600);
    expect(reloaded.entry("a")).toEqual(entry("a"));
    expect(reloaded.entry("b")).toBeUndefined();
  });

  it("keeps to half the browser's storage quota when that is less than the budget", async () => {
    const root = await appDirectory();
    const estimate = vi.spyOn(navigator.storage, "estimate").mockResolvedValue({ quota: 5_200 });
    const index = await createStepCacheIndex(root, 1_000_000);
    estimate.mockRestore();
    const cache = createOpfsStepCache(root, index);
    const stored = { bytes: new Uint8Array(1_000) };
    for (const key of ["a", "b", "c"]) await cache.store(key, entry(key), [stored]);
    expect(await cache.lookup("a")).toBeUndefined();
    expect(await cache.lookup("c")).toBeDefined();
    expect(index.usedBytes()).toBeLessThanOrEqual(2_600);
  });
});

const payload = { bytes: Uint8Array.from({ length: 1_000 }, (_, index) => index % 251) };

async function cacheFolder() {
  return (await directoryAt(await appDirectory(), STEP_CACHE_PATH)) as FileSystemDirectoryHandle;
}

/** Writes a file from a worker, failing at the part `failAt` when it is given. */
function writeInWorker(name: string, parts: Uint8Array[], failAt?: number) {
  const worker = new Worker(new URL("./opfs-writer.worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise<{ ok: boolean }>((resolve, reject) => {
    worker.addEventListener("message", (event: MessageEvent<{ ok: boolean }>) => {
      worker.terminate();
      resolve(event.data);
    });
    worker.addEventListener("error", (event) => {
      worker.terminate();
      reject(new Error(event.message));
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
    worker.postMessage({ name, parts, failAt });
  });
}

describe("OPFS step cache after an interrupted write", () => {
  beforeEach(async () => {
    await freshRoot();
  });

  it("treats a result whose data was cut short as missing", async () => {
    const root = await appDirectory();
    const cache = createOpfsStepCache(root, await createStepCacheIndex(root, 10_000));
    const { parts } = encodeRecord(entry("resize"), [payload]);
    const last = parts.at(-1) as Uint8Array;
    await writeFile(await cacheFolder(), "no-data.bin", parts.slice(0, -1));
    await writeFile(await cacheFolder(), "half.bin", [...parts.slice(0, -1), last.subarray(0, last.byteLength / 2)]);
    for (const key of ["no-data", "half"]) {
      expect(await cache.lookup(key)).toBeUndefined();
      expect(await cache.load(key, 0)).toBeUndefined();
    }
  });

  it("leaves no file behind when a write in a worker fails partway", async () => {
    const root = await appDirectory();
    const cache = createOpfsStepCache(root, await createStepCacheIndex(root, 10_000));
    const { parts } = encodeRecord(entry("resize"), [payload]);
    const outcome = await writeInWorker("k1.bin", parts, parts.length - 1);
    expect(outcome.ok).toBe(false);
    expect(await cache.lookup("k1")).toBeUndefined();
    expect(await listNames(await cacheFolder())).toEqual([]);
  });

  it("replaces a result written again from a worker", async () => {
    const root = await appDirectory();
    const cache = createOpfsStepCache(root, await createStepCacheIndex(root, 10_000));
    await writeInWorker("k1.bin", encodeRecord(entry("first"), [payload]).parts);
    await writeInWorker("k1.bin", encodeRecord(entry("second"), [{ note: "x" }]).parts);
    expect(await cache.lookup("k1")).toEqual(entry("second"));
    expect(await cache.load("k1", 0)).toEqual({ note: "x" });
    expect(await listNames(await cacheFolder())).toEqual(["k1.bin"]);
  });

  it("counts results the index never saved, and deletes broken and unfinished files", async () => {
    const root = await appDirectory();
    const first = await createStepCacheIndex(root, 10_000);
    await createOpfsStepCache(root, first).store("kept", entry("resize"), [payload]);
    // The tab closed before the index was saved, mid-way through two more writes.
    const { parts } = encodeRecord(entry("crop"), [payload]);
    await writeFile(await cacheFolder(), "broken.bin", parts.slice(0, -1));
    await writeFile(await cacheFolder(), "other.bin.1a2b3c.tmp", parts.slice(0, -1));

    const next = await createStepCacheIndex(root, 10_000);
    expect(next.entry("kept")).toEqual(entry("resize"));
    expect(next.usedBytes()).toBe(first.usedBytes());
    expect(await listNames(await cacheFolder())).toEqual(["kept.bin"]);

    const small = await createStepCacheIndex(root, 100);
    expect(small.usedBytes()).toBe(0);
    expect(await listNames(await cacheFolder())).toEqual([]);
  });
});

const spillItem = (name: string) => ({
  meta: {
    kind: "image" as const,
    format: "png" as const,
    name,
    source: { size: 1, format: "png" as const },
  },
  payload: { bytes: new TextEncoder().encode(name) },
});

describe("OPFS spill store", () => {
  it("returns waiting items in pipeline order", async () => {
    const root = await freshRoot();
    const spill = createOpfsSpillStore(root, "run-1", (item) => item.payload);
    await spill.put("join", { id: "s2-1", key: "k2", order: [2, 0] }, spillItem("two"));
    await spill.put("join", { id: "s0-1", key: "k0b", order: [0, 1] }, spillItem("zero-b"));
    await spill.put("join", { id: "s0-2", key: "k0a", order: [0, 0] }, spillItem("zero-a"));
    expect((await spill.list("join")).map(({ key }) => key)).toEqual(["k0a", "k0b", "k2"]);
    const loaded = await spill.load("join", "s2-1");
    expect(new TextDecoder().decode((loaded.payload as { bytes: Uint8Array }).bytes)).toBe("two");
  });

  it("keeps an item that arrives twice as two waiting items, in the order they arrived", async () => {
    const root = await freshRoot();
    const spill = createOpfsSpillStore(root, "run-1", (item) => item.payload);
    await spill.put("join", { id: "s0-2", key: "k", order: [0] }, spillItem("second"));
    await spill.put("join", { id: "s0-1", key: "k", order: [0] }, spillItem("first"));
    const waiting = await spill.list("join");
    expect(waiting.map(({ key, meta }) => [key, meta.name])).toEqual([
      ["k", "first"],
      ["k", "second"],
    ]);
  });

  it("skips files still being written and files cut short", async () => {
    const root = await freshRoot();
    const spill = createOpfsSpillStore(root, "run-1", (item) => item.payload);
    const meta = {
      kind: "image" as const,
      format: "png" as const,
      name: "a.png",
      source: { size: 1, format: "png" as const },
    };
    await spill.put("join", { id: "k0", key: "k0", order: [0] }, { meta, payload: { bytes: new Uint8Array(8) } });
    const folder = (await directoryAt(root, ["runs", "run-1", "spill", "join"])) as FileSystemDirectoryHandle;
    const { parts } = encodeRecord({ key: "k1", order: [1], meta }, [{ bytes: new Uint8Array(8) }]);
    await writeFile(folder, "k1.bin.1a2b3c.tmp", parts);
    await writeFile(folder, "k2.bin", parts.slice(0, -1));
    expect((await spill.list("join")).map(({ key }) => key)).toEqual(["k0"]);
  });
});
