import { beforeEach, describe, expect, it } from "vite-plus/test";
import { estimateRun, fileKey, type RunEvent, runPipeline, type SourceItem } from "@hexlode/core/engine";
import { appDirectory, directoryAt, listNames } from "#/opfs/files";
import { clearRuns } from "#/opfs/run-stores";
import { createStepCacheIndex } from "#/opfs/step-cache";
import { createEngineWorker } from "#/engine-worker";
import { createWorkerPoolHost } from "#/pool-host";
import type { Pipeline } from "@hexlode/format";
import { loadImageItem } from "@hexlode/core/images";
import {
  ALL_FORMAT_FIXTURES,
  chain,
  decodeFile,
  fixtureBytes,
  noisyPixels,
  pngInput,
  unzip,
} from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";

const createWorker = createEngineWorker;

/** Counts the workers it starts. Each crashes on items named `crash.*`. */
function crashingWorkers() {
  const started = { count: 0 };
  const create = () => {
    started.count += 1;
    return new Worker(new URL("./crashing-engine.worker.ts", import.meta.url), { type: "module" });
  };
  return { create, started };
}

/** Sources from fixtures; the ones at `crashAt` are named so the crashing worker dies on them. */
async function crashSources(names: string[], crashAt: number[]) {
  return (await sources(names)).map((source) =>
    crashAt.includes(source.index)
      ? { ...source, meta: { ...source.meta, name: `crash.${source.meta.format}` } }
      : source,
  );
}

/** A worker whose script cannot load, as when the dev server is down. */
const createBrokenWorker =
  (loadFailed: Promise<unknown>[] = []) =>
  () => {
    const worker = new Worker(new URL("/missing-engine.worker.js", location.href), {
      type: "module",
    });
    loadFailed.push(new Promise((resolve) => worker.addEventListener("error", resolve)));
    return worker;
  };

const LOAD_FAILED = "Hexlode could not start its image engine. Check your connection and reload the page.";

function settlesWithin<T>(promise: Promise<T>, ms = 5_000) {
  return Promise.race([
    promise.then(
      (value) => ({ settled: "resolved" as const, value }),
      (reason: unknown) => ({ settled: "rejected" as const, reason }),
    ),
    new Promise<{ settled: "hung" }>((resolve) => setTimeout(() => resolve({ settled: "hung" }), ms)),
  ]);
}

async function sources(names: string[]): Promise<SourceItem[]> {
  return Promise.all(
    names.map(async (name, index) => {
      const bytes = await fixtureBytes(name);
      const file = new File([bytes], name, { lastModified: 1_000 + index });
      return { index, key: fileKey(file), meta: (await loadImageItem(bytes, name)).meta, file };
    }),
  );
}

async function run(
  pipeline: Pipeline,
  host: ReturnType<typeof createWorkerPoolHost>,
  names: string[],
  signal?: AbortSignal,
  onEvent?: (event: RunEvent) => void,
) {
  const events: RunEvent[] = [];
  const result = await runPipeline({
    pipeline,
    registry: productRegistry,
    sources: await sources(names),
    host,
    signal,
    onEvent: (event) => {
      events.push(event);
      onEvent?.(event);
    },
  });
  const statuses = (nodeId: string) =>
    events.flatMap((event) => (event.type === "node-item" && event.nodeId === nodeId ? [event.status] : []));
  return { result, events, statuses };
}

/**
 * Checks what Deduplicate passed on. A new run deletes the last run's files, so each delivery is
 * read before the next run.
 */
const expectDeduplicated = async (result: Awaited<ReturnType<typeof run>>["result"]) => {
  const entries = await unzip(result.deliveries[0].archive as Blob);
  expect(entries.map(({ name }) => name)).toEqual(["photo.png", "photo.jpg"]);
  expect(entries[0].bytes).toEqual(await fixtureBytes("photo.png"));
  expect(entries[1].bytes).toEqual(await fixtureBytes("photo.jpg"));
};

const pipelineNode = (id: string, type: string, settings = {}) => ({
  id,
  type,
  settings,
  position: { x: 0, y: 0 },
});

const webpPipeline = (quality: number) =>
  chain(
    ["rotate", { auto: true }],
    ["resize", { mode: "percent", percent: 50 }],
    ["strip-metadata", { mode: "copyright" }],
    ["convert", { format: "webp", webp: { quality } }],
  );

/** One image large enough to be worth encoding on another worker, sent to Output by five paths. */
async function branchyRun() {
  const { name, bytes } = await pngInput("noise.png", noisyPixels(400));
  const file = new File([bytes as Uint8Array<ArrayBuffer>], name, { lastModified: 1 });
  const { meta } = await loadImageItem(bytes, name);
  const source: SourceItem = { index: 0, key: fileKey(file), meta, file };
  const connections = [
    ["files", "gray"],
    ["files", "sepia"],
    ["files", "invert"],
    ["files", "slow"],
    ["slow", "out"],
    ["gray", "out"],
    ["sepia", "out"],
    ["invert", "out"],
    ["files", "out"],
  ].map(([from, target]) => ({ id: `${from}-${target}`, source: from, sourcePort: "out", target }));
  const pipeline: Pipeline = {
    nodes: [
      pipelineNode("files", "files"),
      pipelineNode("slow", "convert", { format: "avif" }),
      pipelineNode("gray", "filters", { filter: "grayscale", strength: 100 }),
      pipelineNode("sepia", "filters", { filter: "sepia", strength: 100 }),
      pipelineNode("invert", "filters", { filter: "invert", strength: 100 }),
      pipelineNode("out", "output"),
    ],
    connections,
  };
  return { pipeline, source };
}

/** Counts the encodes sent to workers, to be done for another worker. */
function countLent(create: () => Worker, onLent = () => {}) {
  const lent = { count: 0 };
  const createCounted = () => {
    const worker = create();
    const postMessage = worker.postMessage.bind(worker);
    worker.postMessage = (message: unknown, transfer?: unknown) => {
      postMessage(message, { transfer: transfer as Transferable[] | undefined });
      if ((message as { type: string }).type !== "encode") return;
      lent.count += 1;
      onLent();
    };
    return worker;
  };
  return { lent, create: createCounted };
}

async function runBranchy(size: number, create: () => Worker) {
  const { pipeline, source } = await branchyRun();
  const host = createWorkerPoolHost({ size, createWorker: create, index: null });
  const events: RunEvent[] = [];
  const outcome = await settlesWithin(
    runPipeline({
      pipeline,
      registry: productRegistry,
      sources: [source],
      host,
      onEvent: (event) => events.push(event),
    }),
    50_000,
  );
  if (outcome.settled !== "resolved") throw new Error(`The run ${outcome.settled}.`);
  const { status, deliveries } = outcome.value;
  // A new run deletes this one's files, so they are read first.
  const entries = await unzip(deliveries[0].archive as Blob);
  host.dispose();
  const failed = events.filter((event) => event.type === "node-item" && event.status === "failed");
  return { status, files: deliveries[0].files, entries, failed };
}

/** The first worker's codecs cannot load; the ones started after it can. */
function unloadableThenWorking() {
  let started = 0;
  return () => {
    started += 1;
    if (started > 1) return createWorker();
    return new Worker(new URL("./unloadable-codecs-engine.worker.ts", import.meta.url), { type: "module" });
  };
}

describe("a codec that fails to load", () => {
  it("is not called a damaged file, and is loaded again for the next image", async () => {
    const host = createWorkerPoolHost({ size: 1, createWorker: unloadableThenWorking(), index: null });

    const { result, events } = await run(chain(["convert", { format: "png" }]), host, ["photo.jpg", "plain.jpg"]);

    const failed = events.flatMap((event) => (event.type === "node-item" && event.status === "failed" ? [event] : []));
    expect(failed.map((event) => [event.source, event.error, event.fault?.name])).toEqual([
      [0, "The image converter could not be loaded. Check your connection and try again.", "CodecLoadError"],
    ]);
    expect(result.deliveries[0]?.files.map((file) => file.name)).toEqual(["plain.png"]);
    host.dispose();
  });
});

describe("worker pool", () => {
  beforeEach(async () => {
    const root = await appDirectory();
    for (const name of await listNames(root)) await root.removeEntry(name, { recursive: true });
  });

  it("passes the items Deduplicate keeps on from storage, and reuses them on the next run", async () => {
    const root = await appDirectory();
    const index = await createStepCacheIndex(root, 1024 ** 3);
    const host = createWorkerPoolHost({ size: 2, createWorker, index });
    const pipeline = chain(["deduplicate", { mode: "exact" }]);
    // photo.png and photo.qoi have the same pixels; photo.jpg is lossy, so it differs.
    const names = ["photo.png", "photo.jpg", "photo.qoi"];
    const first = await run(pipeline, host, names);
    expect(first.result.status).toBe("complete");
    expect(first.statuses("deduplicate-1")).toEqual(["processed"]);
    await expectDeduplicated(first.result);
    const second = await run(pipeline, host, names);
    expect(second.statuses("deduplicate-1")).toEqual(["cached"]);
    await expectDeduplicated(second.result);
    host.dispose();
  });

  it("delivers documents and data that nodes make in workers", async () => {
    const host = createWorkerPoolHost({ size: 2, createWorker, index: null });
    const pipeline: Pipeline = {
      nodes: [
        pipelineNode("files", "files"),
        pipelineNode("pdf", "images-to-pdf", { name: "album" }),
        pipelineNode("palette", "palette", { count: 2 }),
        pipelineNode("icons", "favicon"),
        pipelineNode("out-pdf", "output"),
        pipelineNode("out-palette", "output"),
        pipelineNode("out-icons", "output"),
      ],
      connections: [
        ["files", "pdf"],
        ["files", "palette"],
        ["files", "icons"],
        ["pdf", "out-pdf"],
        ["palette", "out-palette"],
        ["icons", "out-icons"],
      ].map(([source, target]) => ({
        id: `${source}-${target}`,
        source,
        sourcePort: "out",
        target,
      })),
    };
    const { result } = await run(pipeline, host, ["photo.jpg", "photo.png"]);
    host.dispose();
    expect(result.status).toBe("complete");
    const delivered = async (nodeId: string) => {
      const delivery = result.deliveries.find((entry) => entry.nodeId === nodeId);
      return unzip(delivery?.archive as Blob);
    };
    const [pdf] = await delivered("out-pdf");
    expect(pdf.name).toBe("album.pdf");
    const pdfText = new TextDecoder("latin1").decode(pdf.bytes);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText.match(/\/Type \/Page(?!s)/g)).toHaveLength(2);
    const palettes = await delivered("out-palette");
    // Workers finish in any order, so Output numbers whichever arrives second.
    expect(palettes.map(({ name }) => name).toSorted()).toEqual(["photo.palette-2.json", "photo.palette.json"]);
    const values = palettes.map(({ bytes }) => JSON.parse(new TextDecoder().decode(bytes)));
    const png = values.find((value) => value.image === "photo.png");
    expect(png.colours.map(({ hex }: { hex: string }) => hex)).toEqual(["#0000ff", "#ff0000"]);
    const icons = (await delivered("out-icons")).map(({ name }) => name);
    expect(icons).toContain("photo/favicon.ico");
    expect(icons).toContain("photo/site.webmanifest");
    // Both images are named photo, so Output numbers the second set's files.
    expect(icons.filter((name) => name.startsWith("photo/icon-512"))).toHaveLength(2);
    expect(icons).toHaveLength(18);
  });

  it("runs items in workers and delivers a ZIP backed by OPFS", async () => {
    const host = createWorkerPoolHost({ size: 2, createWorker, index: null });
    const { result } = await run(chain(["convert", { format: "png" }]), host, ALL_FORMAT_FIXTURES);
    host.dispose();
    expect(result.status).toBe("complete");
    const archive = result.deliveries[0].archive as Blob;
    const entries = await unzip(archive);
    expect(entries.map(({ name }) => name).toSorted()).toEqual(
      [
        "photo.png",
        "photo-2.png",
        "photo-3.png",
        "photo-4.png",
        "photo-5.png",
        "photo-6.png",
        "photo-7.png",
      ].toSorted(),
    );
    for (const entry of entries) {
      expect(await decodeFile(entry.bytes)).toMatchObject({ format: "png", width: 48, height: 32 });
    }
    // Workers finish in any order; each file still names the source it came from.
    const { files } = result.deliveries[0];
    expect(files.map((file) => file.source).toSorted()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(files.map((file) => file.size)).toEqual(entries.map((entry) => entry.bytes.byteLength));
  });

  it("runs only the changed node and the nodes after it on the next run", async () => {
    const root = await appDirectory();
    const index = await createStepCacheIndex(root, 1024 ** 3);
    const host = createWorkerPoolHost({ size: 2, createWorker, index });
    const first = await run(webpPipeline(80), host, ["photo.jpg", "oriented.jpg"]);
    expect(first.statuses("resize-2")).toEqual(["processed", "processed"]);
    const estimate = estimateRun({
      pipeline: webpPipeline(40),
      registry: productRegistry,
      sources: await sources(["photo.jpg", "oriented.jpg"]),
      workers: 2,
      lookup: index.entry,
    });
    expect(estimate).toMatchObject({ cached: 6, encodes: 2 });
    const second = await run(webpPipeline(40), host, ["photo.jpg", "oriented.jpg"]);
    host.dispose();
    expect(second.statuses("rotate-1")).toEqual(["cached", "cached"]);
    expect(second.statuses("resize-2")).toEqual(["cached", "cached"]);
    expect(second.statuses("strip-metadata-3")).toEqual(["cached", "cached"]);
    expect(second.statuses("convert-4")).toEqual(["processed", "processed"]);
    const entries = await unzip(second.result.deliveries[0].archive as Blob);
    const upright = entries.find(({ name }) => name === "oriented.webp") as { bytes: Uint8Array };
    expect(await decodeFile(upright.bytes)).toMatchObject({ format: "webp", width: 16, height: 24 });
  });

  it("cancels a run and keeps the items already finished", async () => {
    const controller = new AbortController();
    const host = createWorkerPoolHost({ size: 1, createWorker, index: null });
    const { result } = await run(
      chain(["convert", { format: "avif" }]),
      host,
      ALL_FORMAT_FIXTURES,
      controller.signal,
      (event) => {
        if (event.type === "item-finished") controller.abort();
      },
    );
    host.dispose();
    expect(result.status).toBe("cancelled");
    expect(result.deliveries[0].files.length).toBeGreaterThanOrEqual(1);
    expect(result.deliveries[0].files.length).toBeLessThan(ALL_FORMAT_FIXTURES.length);
  });

  it("starts workers again for a run after a cancelled one", async () => {
    const controller = new AbortController();
    const host = createWorkerPoolHost({ size: 1, createWorker, index: null });
    const pipeline = chain(["convert", { format: "png" }]);
    const cancelled = await run(pipeline, host, ALL_FORMAT_FIXTURES, controller.signal, (event) => {
      if (event.type === "item-finished") controller.abort();
    });
    const next = await settlesWithin(run(pipeline, host, ["photo.jpg", "oriented.jpg"]));
    host.dispose();
    expect(cancelled.result.status).toBe("cancelled");
    expect(next.settled).toBe("resolved");
    if (next.settled !== "resolved") return;
    expect(next.value.result.status).toBe("complete");
    const entries = await unzip(next.value.result.deliveries[0].archive as Blob);
    expect(entries.map(({ name }) => name)).toEqual(["photo.png", "oriented.png"]);
    expect(await decodeFile(entries[0].bytes)).toMatchObject({ format: "png", width: 48 });
  });

  it("fails only the item whose worker crashed, and runs the rest on a new worker", async () => {
    const workers = crashingWorkers();
    const host = createWorkerPoolHost({ size: 1, createWorker: workers.create, index: null });
    const events: RunEvent[] = [];
    const result = await runPipeline({
      pipeline: chain(["convert", { format: "png" }]),
      registry: productRegistry,
      sources: await crashSources(["photo.png", "photo.jpg", "oriented.jpg"], [0]),
      host,
      onEvent: (event) => events.push(event),
    });
    host.dispose();
    expect(result.status).toBe("complete");
    expect(workers.started.count).toBe(2);
    const failed = events.filter((event) => event.type === "node-item" && event.status === "failed");
    expect(failed).toMatchObject([{ source: 0, error: "The image engine stopped while working on this file." }]);
    const entries = await unzip(result.deliveries[0].archive as Blob);
    expect(entries.map(({ name }) => name)).toEqual(["photo.png", "oriented.png"]);
    // oriented.jpg is stored sideways and comes out upright.
    expect(await Promise.all(entries.map(({ bytes }) => decodeFile(bytes)))).toMatchObject([
      { format: "png", width: 48, height: 32 },
      { format: "png", width: 32, height: 48 },
    ]);
  });

  it("encodes one image's branches on idle workers and delivers the same files in the same order", async () => {
    const alone = await runBranchy(1, createWorker);
    const { lent, create } = countLent(createWorker);
    const shared = await runBranchy(4, create);
    expect(lent.count).toBeGreaterThan(0);
    expect(alone.status).toBe("complete");
    expect(shared.status).toBe("complete");
    expect(shared.failed).toEqual([]);
    expect(shared.files.map(({ name }) => name).toSorted()).toEqual([
      "noise-2.png",
      "noise-3.png",
      "noise-4.png",
      "noise.avif",
      "noise.png",
    ]);
    // Names are given in the order of the walk, whichever encode finished first.
    expect(shared.files).toEqual(alone.files);
    expect(shared.files.every(({ source }) => source === 0)).toBe(true);
    for (const [index, entry] of shared.entries.entries()) expect(entry.bytes).toEqual(alone.entries[index].bytes);
  });

  it("encodes on its own when the worker that helps it crashes", async () => {
    const { lent, create } = countLent(crashingWorkers().create);
    const { status, files, entries, failed } = await runBranchy(3, create);
    expect(lent.count).toBeGreaterThan(0);
    expect(status).toBe("complete");
    expect(failed).toEqual([]);
    expect(files).toHaveLength(5);
    for (const entry of entries) expect(await decodeFile(entry.bytes)).toMatchObject({ width: 400, height: 400 });
  });

  it("stops at once when a run is cancelled while other workers encode for it", async () => {
    const { pipeline, source } = await branchyRun();
    const controller = new AbortController();
    const { create } = countLent(createWorker, () => controller.abort());
    const host = createWorkerPoolHost({ size: 3, createWorker: create, index: null });
    const running = runPipeline({
      pipeline,
      registry: productRegistry,
      sources: [source],
      host,
      signal: controller.signal,
    });
    const outcome = await settlesWithin(running, 20_000);
    host.dispose();
    expect(outcome).toMatchObject({ settled: "resolved", value: { status: "cancelled" } });
  });

  it("keeps items on other workers going when one worker crashes", async () => {
    const workers = crashingWorkers();
    const host = createWorkerPoolHost({ size: 2, createWorker: workers.create, index: null });
    const result = await runPipeline({
      pipeline: chain(["convert", { format: "avif" }]),
      registry: productRegistry,
      sources: await crashSources(["photo.png", "photo.jpg"], [0]),
      host,
    });
    host.dispose();
    expect(result.status).toBe("complete");
    const entries = await unzip(result.deliveries[0].archive as Blob);
    expect(entries.map(({ name }) => name)).toEqual(["photo.avif"]);
    expect(await decodeFile(entries[0].bytes)).toMatchObject({ format: "avif", width: 48 });
  });

  it("fails work with the reason when a worker cannot set up the run", async () => {
    const host = createWorkerPoolHost({ size: 1, createWorker, index: null });
    await host.begin({
      runId: "unknown-node",
      pipeline: chain(["no-such-node"]),
      plan: undefined as never,
    });
    const [source] = await sources(["photo.jpg"]);
    const outcome = await settlesWithin(host.runSource(source, () => {}, new AbortController().signal));
    host.dispose();
    expect(outcome).toMatchObject({
      settled: "rejected",
      reason: new Error("Unknown node type: no-such-node"),
    });
  });

  it("keeps the files of a run still going in another tab", async () => {
    const pipeline = chain(["convert", { format: "png" }]);
    const [source] = await sources(["photo.jpg"]);
    const otherTab = createWorkerPoolHost({ size: 1, createWorker, index: null });
    await otherTab.begin({ runId: "other-tab", pipeline, plan: undefined as never });
    await otherTab.runSource(source, () => {}, new AbortController().signal);
    const thisTab = createWorkerPoolHost({ size: 1, createWorker, index: null });
    await thisTab.begin({ runId: "this-tab", pipeline, plan: undefined as never });
    await clearRuns(await appDirectory());
    const outcome = await settlesWithin(otherTab.deliver("out"));
    otherTab.dispose();
    thisTab.dispose();
    expect(outcome.settled).toBe("resolved");
    if (outcome.settled !== "resolved") return;
    const [entry] = await unzip(outcome.value.archive as Blob);
    expect(await decodeFile(entry.bytes)).toMatchObject({ format: "png", width: 48, height: 32 });
  });

  it("clears a run once the tab that ran it moves on or closes", async () => {
    const pipeline = chain(["convert", { format: "png" }]);
    const root = await appDirectory();
    const runs = async () => listNames((await directoryAt(root, ["runs"])) as FileSystemDirectoryHandle);
    const host = createWorkerPoolHost({ size: 1, createWorker, index: null });
    await host.begin({ runId: "first", pipeline, plan: undefined as never });
    await directoryAt(root, ["runs", "first"]);
    await host.begin({ runId: "second", pipeline, plan: undefined as never });
    await directoryAt(root, ["runs", "second"]);
    await clearRuns(root);
    expect(await runs()).toEqual(["second"]);
    host.dispose();
    await clearRuns(root);
    expect(await runs()).toEqual([]);
  });

  it("rejects work sent to a worker whose script failed to load", async () => {
    const loadFailed: Promise<unknown>[] = [];
    const host = createWorkerPoolHost({
      size: 1,
      createWorker: createBrokenWorker(loadFailed),
      index: null,
    });
    await host.begin({
      runId: "broken",
      pipeline: chain(["convert", { format: "png" }]),
      plan: undefined as never,
    });
    await Promise.all(loadFailed);
    const [source] = await sources(["photo.jpg"]);
    const outcome = await settlesWithin(host.runSource(source, () => {}, new AbortController().signal));
    host.dispose();
    expect(outcome).toMatchObject({ settled: "rejected", reason: new Error(LOAD_FAILED) });
  });

  it("fails a run with a readable error when the engine cannot load, and again on retry", async () => {
    const host = createWorkerPoolHost({ size: 2, createWorker: createBrokenWorker(), index: null });
    const pipeline = chain(["convert", { format: "png" }]);
    const first = await settlesWithin(run(pipeline, host, ["photo.jpg", "oriented.jpg"]));
    const retry = await settlesWithin(run(pipeline, host, ["photo.jpg", "oriented.jpg"]));
    host.dispose();
    expect([first.settled, retry.settled]).toEqual(["resolved", "resolved"]);
    for (const outcome of [first, retry]) {
      if (outcome.settled !== "resolved") continue;
      expect(outcome.value.result).toMatchObject({ status: "failed", error: LOAD_FAILED });
    }
  });

  it("starts fresh workers on the next run once the engine loads again", async () => {
    let serverUp = false;
    const broken = createBrokenWorker();
    const host = createWorkerPoolHost({
      size: 1,
      createWorker: () => (serverUp ? createWorker() : broken()),
      index: null,
    });
    const pipeline = chain(["convert", { format: "png" }]);
    const down = await run(pipeline, host, ["photo.jpg"]);
    serverUp = true;
    const up = await run(pipeline, host, ["photo.jpg"]);
    host.dispose();
    expect(down.result.status).toBe("failed");
    expect(up.result.status).toBe("complete");
  });
});
