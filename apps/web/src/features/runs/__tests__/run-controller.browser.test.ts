import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { chain, decodeFile, fixtureBytes, unzip } from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";
import type * as EngineRuntimeModule from "#/features/runs/engine-runtime";
import { createRunController, downloadDeliveries, type RunController } from "#/features/runs/run-controller";
import { ADDED_LATE, outputResults } from "#/features/runs/run-results";
import type * as UsageModule from "#/features/usage/usage";

async function photo(name = "photo.jpg") {
  const bytes = await fixtureBytes(name);
  return { file: new File([bytes], name, { lastModified: 1 }), relativePath: name };
}

const tracked = vi.hoisted(() => [] as { event: string; properties: Record<string, unknown> }[]);

vi.mock("#/features/usage/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof UsageModule>()),
  track: (event: string, properties: Record<string, unknown>) => {
    tracked.push({ event, properties });
  },
}));

const workersCreated = vi.hoisted(() => ({ count: 0 }));

vi.mock("#/features/runs/engine-runtime", async (importOriginal) => {
  const original = await importOriginal<typeof EngineRuntimeModule>();
  return {
    ...original,
    createEngineWorker: () => {
      workersCreated.count += 1;
      return original.createEngineWorker();
    },
  };
});

function runStarted() {
  return tracked.filter(({ event }) => event === "run_started").at(-1)?.properties;
}

let controller: RunController | undefined;

function create(outputNodeId?: string) {
  controller = createRunController({
    registry: productRegistry,
    surface: "studio",
    outputNodeId,
  });
  return controller;
}

/** Why a PNG is refused by a page that shrinks images to a size and keeps their format. */
async function reasonOn(page: Pick<Parameters<typeof createRunController>[0], "surface" | "tool">) {
  controller?.dispose();
  controller = createRunController({ registry: productRegistry, ...page });
  await controller.setPipeline(chain(["compress-to-size", { format: "original" }]));
  const [refused] = await controller.addFiles([await photo("photo.png")]);
  return refused?.reason;
}

afterEach(async () => {
  tracked.splice(0);
  controller?.dispose();
  controller = undefined;
  vi.restoreAllMocks();
});

// Two files listed but one in the archive, so packing fails on the second.
const brokenDelivery = (name: string) => ({
  nodeId: name,
  bytes: 1,
  files: [
    { name: "a.txt", size: 1 },
    { name: "b.txt", size: 1 },
  ],
  archive: new File(["a"], `${name}.zip`),
});

describe("run controller", () => {
  it("downloads each output on its own when they cannot be packed together", async () => {
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    await downloadDeliveries([brokenDelivery("first"), brokenDelivery("second")], "studio");
    expect(names).toEqual(["first.zip", "second.zip"]);
  });

  it("lets the user run again after a run fails to start", async () => {
    const runs = create();
    const pipeline = chain(["convert", { format: "png" }]);
    // A second Files node makes the run fail before any work starts.
    pipeline.nodes.push({ id: "files-2", type: "files", settings: {}, position: { x: 0, y: 200 } });
    await runs.setPipeline(pipeline);
    await runs.addFiles([await photo()]);
    expect(runs.getState().sources).toHaveLength(1);
    await runs.start().catch(() => undefined);
    expect(runs.getState()).toMatchObject({
      running: false,
      error: "A pipeline needs exactly one Files node.",
    });
  });

  it("returns the files it refuses, also when the pipeline changes meanwhile", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    const notes = { file: new File(["no image"], "notes.txt"), relativePath: "notes.txt" };
    const adding = runs.addFiles([await photo(), notes]);
    void runs.setPipeline(chain(["convert", { format: "webp" }]));
    expect((await adding).map(({ name }) => name)).toEqual(["notes.txt"]);
  });

  it("returns the files it refuses, also when they come before the pipeline", async () => {
    const runs = create();
    const notes = { file: new File(["no image"], "notes.txt"), relativePath: "notes.txt" };
    const adding = runs.addFiles([await photo(), notes]);
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    expect((await adding).map(({ name }) => name)).toEqual(["notes.txt"]);
    expect(runs.getState().sources).toHaveLength(1);
  });

  it("keeps cleared files cleared when they were still being read", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    const adding = runs.addFiles([await photo(), await photo("oriented.jpg")]);
    await runs.clearFiles();
    await adding;
    expect(runs.getState()).toMatchObject({ files: [], sources: [], preparing: false });
    expect(await runs.start()).toBeUndefined();
  });

  it("counts each added file once, and not the ones carried from the page before", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo()], { carried: true });
    const second = await photo("oriented.jpg");
    await runs.addFiles([second]);
    await runs.addFiles([second]);
    const added = tracked.filter(({ event }) => event === "files_added").map(({ properties }) => properties);
    expect(added).toEqual([{ surface: "studio", accepted: 1, refused: 0, refusalCodes: [] }]);
  });

  it("reports how many times a saved pipeline has run", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo()]);
    await runs.start({ pipelineRuns: 3 });
    expect(runStarted()).toMatchObject({ surface: "studio", itemCount: 1, pipelineRuns: 3 });
  });

  it("reports no run count for a pipeline that is not saved", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo()]);
    await runs.start();
    expect(runStarted()).toMatchObject({ surface: "studio", itemCount: 1 });
    expect(runStarted()).not.toHaveProperty("pipelineRuns");
  });

  it("reads each file header once, however often the pipeline or the files change", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    const first = await photo();
    const reads = vi.spyOn(first.file, "slice");
    await runs.addFiles([first]);
    expect(reads).toHaveBeenCalledTimes(1);
    await runs.setPipeline(chain(["convert", { format: "webp" }]));
    await runs.addFiles([await photo("oriented.jpg")]);
    await runs.setPipeline(chain(["optimize-png"]));
    expect(reads).toHaveBeenCalledTimes(1);
    // The accept filter still runs on the cached headers: Optimize PNG takes no JPEG.
    expect(runs.getState()).toMatchObject({ sources: [] });
    expect(runs.getState().refused.map((file) => file.code)).toEqual(["not_accepted", "not_accepted"]);
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    expect(runs.getState().sources.map((source) => [source.index, source.meta.name])).toEqual([
      [0, "photo.jpg"],
      [1, "oriented.jpg"],
    ]);
  });

  it("refuses a format in the words of the page it is on", async () => {
    expect(await reasonOn({ surface: "studio" })).toMatch(/^No branch takes PNG images/);
    expect(await reasonOn({ surface: "pipeline-tool" })).toMatch(/^This tool takes .+ images, not PNG\.$/);
    expect(await reasonOn({ surface: "quick-tool", tool: "compress" })).toBe(
      "PNG images have no quality to lower. Choose JPEG or WebP as the format.",
    );
  });

  it("does not prepare again when only node positions change", async () => {
    const runs = create();
    const pipeline = chain(["convert", { format: "png" }]);
    await runs.setPipeline(pipeline);
    await runs.addFiles([await photo()]);
    let notified = 0;
    const unsubscribe = runs.subscribe(() => {
      notified += 1;
    });
    await runs.setPipeline({
      ...pipeline,
      nodes: pipeline.nodes.map((node) => ({ ...node, position: { x: 5, y: 5 } })),
    });
    unsubscribe();
    expect(notified).toBe(0);
  });

  it("keeps an image added during a run waiting, and says so in the results", async () => {
    const runs = create();
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo()]);
    const running = runs.start();
    await runs.addFiles([await photo("oriented.jpg")]);
    await running;
    const state = runs.getState();
    expect(state.sources).toHaveLength(2);
    expect(state.stats.deliveries.out?.files).toHaveLength(1);
    expect(outputResults(state, "out").map(({ status, detail }) => [status, detail])).toEqual([
      ["done", ""],
      ["waiting", ADDED_LATE],
    ]);
  });

  it("drops the results of a run once the pipeline or the files change", async () => {
    const runs = create();
    const pipeline = chain(["convert", { format: "png" }]);
    await runs.setPipeline(pipeline);
    await runs.addFiles([await photo(), await photo("oriented.jpg")]);
    await runs.start();
    expect(runs.getState().stats).toMatchObject({ status: "complete" });
    expect(Object.keys(runs.getState().stats.deliveries)).toEqual(["out"]);

    // Moving nodes keeps the results; anything else describes a pipeline that has not run.
    await runs.setPipeline({
      ...pipeline,
      nodes: pipeline.nodes.map((node) => ({ ...node, position: { x: 1, y: 1 } })),
    });
    expect(runs.getState().stats.status).toBe("complete");
    await runs.setPipeline(chain(["convert", { format: "webp" }]));
    expect(runs.getState().stats).toMatchObject({ status: "idle", deliveries: {}, sources: {} });

    await runs.start();
    expect(runs.getState().stats.status).toBe("complete");
    await runs.removeFile("photo.jpg");
    expect(runs.getState().stats).toMatchObject({ status: "idle", deliveries: {} });

    await runs.start();
    await runs.addFiles([await photo()]);
    expect(runs.getState().stats.status).toBe("idle");
  });

  it("keeps result rows by source key", async () => {
    const runs = create("out");
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo(), await photo("oriented.jpg")]);
    await runs.start();
    const { stats, sources } = runs.getState();
    expect(sources.map((source) => stats.sources[source.key]?.status)).toEqual(["done", "done"]);
  });

  it("keeps its engine workers from one run to the next", async () => {
    const runs = create("out");
    await runs.setPipeline(chain(["convert", { format: "png" }]));
    await runs.addFiles([await photo()]);
    workersCreated.count = 0;
    expect((await runs.start())?.status).toBe("complete");
    const workers = workersCreated.count;
    expect(workers).toBe(runs.getState().workers);
    await runs.setPipeline(chain(["convert", { format: "webp" }]));
    const second = await runs.start();
    expect(second?.status).toBe("complete");
    expect(workersCreated.count).toBe(workers);
    const [entry] = await unzip(second?.deliveries[0].archive as Blob);
    expect(await decodeFile(entry.bytes)).toMatchObject({ format: "webp" });

    // A different archive name is a setting of the pool, so it starts new workers.
    const renamed = chain(["convert", { format: "png" }]);
    renamed.nodes[2].settings = { archiveName: "renamed" };
    await runs.setPipeline(renamed);
    await runs.start();
    expect(workersCreated.count).toBe(workers * 2);
  });
});
