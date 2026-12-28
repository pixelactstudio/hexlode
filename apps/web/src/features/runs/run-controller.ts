/**
 * Everything a page needs to run a pipeline on the user's files: preparing sources, the estimate,
 * starting and cancelling runs, statistics and deliveries. Plain TypeScript; pages subscribe.
 */

import {
  type Delivery,
  type Estimate,
  estimateRun,
  faultOf,
  filesAccepts,
  type NodeRegistry,
  runPipeline,
  type SourceItem,
} from "@hexlode/core/engine";
import { ALL_IMAGE_TYPES, describeTypes, itemType, type ItemTypeSet, type Pipeline } from "@hexlode/format";
import {
  choosePoolSize,
  createWorkerPoolHost,
  deviceProfile,
  type FolderTarget,
  type StepCacheIndex,
  writesJxl,
} from "@hexlode/host-browser";
import { FORMAT_NAMES, type InputFile, prepareSources, type RefusedFile } from "@hexlode/core/images";
import { sameFile } from "#/features/image-input/tray";
import { sameGraph } from "#/features/pipelines/graph";
import { recordRunSpeed, speedFactor } from "#/features/runs/calibration";
import { deliveryFile, zipDeliveries } from "#/features/runs/delivery-files";
import { createEngineWorker, engineRuntime } from "#/features/runs/engine-runtime";
import { createRunStats, type RunSnapshot } from "#/features/runs/run-stats";
import type { QUICK_TOOLS, SURFACES } from "#/features/usage/events";
import { pipelineShape } from "#/features/usage/pipeline-shape";
import { reportError, track } from "#/features/usage/usage";
import { downloadBlob } from "#/lib/download";

export type Surface = (typeof SURFACES)[number];

export interface RunControllerState {
  files: InputFile[];
  sources: SourceItem[];
  refused: RefusedFile[];
  accepts: ItemTypeSet;
  estimate: Estimate | null;
  workers: number;
  preparing: boolean;
  running: boolean;
  stats: RunSnapshot;
  error: string | null;
  /** The keys of the images the last run was given. Null before the first run. */
  runKeys: ReadonlySet<string> | null;
}

export interface StartOptions {
  folders?: Map<string, FolderTarget>;
  singleFileAsIs?: boolean;
  /** For a saved pipeline, how many times it has run with this run, for the run event. */
  pipelineRuns?: number;
}

/** The settings a worker pool is created with. A pool serves the next run when they match. */
interface PoolSettings {
  size: number;
  index: StepCacheIndex | null;
  folders?: Map<string, FolderTarget>;
  archiveNames: Map<string, string>;
  singleFileAsIs?: boolean;
}

function sameMap<V>(a: Map<string, V> | undefined, b: Map<string, V> | undefined) {
  if ((a?.size ?? 0) !== (b?.size ?? 0)) return false;
  for (const [key, value] of a ?? []) if (b?.get(key) !== value) return false;
  return true;
}

function samePool(a: PoolSettings, b: PoolSettings) {
  return (
    a.size === b.size &&
    a.index === b.index &&
    Boolean(a.singleFileAsIs) === Boolean(b.singleFileAsIs) &&
    sameMap(a.folders, b.folders) &&
    sameMap(a.archiveNames, b.archiveNames)
  );
}

function filesNodeId(pipeline: Pipeline, registry: NodeRegistry) {
  return pipeline.nodes.find((node) => registry.get(node.type)?.hasInput === false)?.id;
}

type Header = { source: Omit<SourceItem, "index"> } | { refused: RefusedFile };

/**
 * Turns files into source items like `prepareSources`, but reads each file's header once: the
 * result is kept per File object, so a new pipeline or another added file only filters again.
 * `refusal` words why a format the pipeline does not take is refused.
 */
function createSourceReader(refusal: (format: string, accepted: string) => string) {
  const headers = new WeakMap<File, { relativePath: string; header: Promise<Header> }>();

  const headerOf = (input: InputFile) => {
    const cached = headers.get(input.file);
    if (cached?.relativePath === input.relativePath) return cached.header;
    const header = prepareSources([input], ALL_IMAGE_TYPES).then(({ sources: [source], refused: [refusal] }): Header =>
      source ? { source } : { refused: refusal },
    );
    headers.set(input.file, { relativePath: input.relativePath, header });
    header.catch(() => headers.delete(input.file));
    return header;
  };

  return async (inputs: InputFile[], accepts: ItemTypeSet) => {
    const sources: SourceItem[] = [];
    const refused: RefusedFile[] = [];
    for (const input of inputs) {
      const name = input.relativePath || input.file.name;
      if (accepts.size === 0) {
        refused.push({
          name,
          code: "no_branches",
          reason: "Connect the Files node to another node first.",
        });
        continue;
      }
      const header = await headerOf(input);
      if ("refused" in header) {
        refused.push(header.refused);
        continue;
      }
      const format = header.source.meta.format as keyof typeof FORMAT_NAMES;
      if (!accepts.has(itemType("image", format))) {
        refused.push({
          name,
          code: "not_accepted",
          reason: refusal(FORMAT_NAMES[format], describeTypes(accepts)),
        });
        continue;
      }
      sources.push({ ...header.source, index: sources.length });
    }
    return { sources, refused };
  };
}

export function createRunController(options: {
  registry: NodeRegistry;
  surface: Surface;
  tool?: (typeof QUICK_TOOLS)[number];
  /** The slug of the built-in tool that runs, for the run events. */
  builtInTool?: string;
  outputNodeId?: string;
}) {
  const { registry, surface, tool, builtInTool } = options;
  const stats = createRunStats({ outputNodeId: options.outputNodeId });
  const listeners = new Set<() => void>();
  let pipeline: Pipeline | undefined;
  let pipelineArrived!: () => void;
  const firstPipeline = new Promise<void>((resolve) => {
    pipelineArrived = resolve;
  });
  let controller: AbortController | undefined;
  let host: { pool: ReturnType<typeof createWorkerPoolHost>; settings: PoolSettings } | undefined;
  let preparation = 0;
  // Only the Studio shows branches. Compress refuses PNG and QOI, and only when it has to keep them.
  const readSources = createSourceReader((format, accepted) => {
    if (surface === "studio") return `No branch takes ${format} images. This pipeline accepts ${accepted}.`;
    if (tool === "compress") return `${format} images have no quality to lower. Choose JPEG or WebP as the format.`;
    return `This tool takes ${accepted}, not ${format}.`;
  });
  let state: RunControllerState = {
    files: [],
    sources: [],
    refused: [],
    accepts: new Set(),
    estimate: null,
    workers: 1,
    preparing: false,
    running: false,
    stats: stats.snapshot(),
    error: null,
    runKeys: null,
  };

  const set = (changes: Partial<RunControllerState>) => {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  };

  // Run stats tell subscribers at most once per frame, however many events arrive.
  stats.subscribe(() => set({ stats: stats.snapshot() }));

  /** Results of a finished run describe its pipeline and files; drop them once either changes. */
  const dropResults = () => {
    if (!state.running && stats.snapshot().status !== "idle") stats.reset();
  };

  const prepare = async () => {
    if (!pipeline) return;
    const current = ++preparation;
    const preparing = pipeline;
    set({ preparing: true });
    const filesId = filesNodeId(preparing, registry);
    const accepts = filesId ? filesAccepts(preparing, registry, filesId) : new Set<never>();
    set({ accepts });
    try {
      const { sources, refused } = await readSources(state.files, accepts);
      if (current !== preparation) return;
      const largest = sources.reduce((most, s) => Math.max(most, (s.meta.width ?? 0) * (s.meta.height ?? 0) * 4), 0);
      const jxl = writesJxl(
        preparing,
        sources.map((source) => source.meta.format),
      );
      const workers = choosePoolSize(deviceProfile(largest, jxl));
      const { index } = await engineRuntime();
      let estimate: Estimate | null = null;
      try {
        estimate = estimateRun({
          pipeline: preparing,
          registry,
          sources,
          workers,
          lookup: index ? (key) => index.entry(key) : undefined,
          speedFactor: speedFactor(),
        });
      } catch {
        estimate = null;
      }
      if (current !== preparation) return;
      set({ sources, refused, workers, estimate, preparing: false, error: null });
    } catch (reason) {
      if (current !== preparation) return;
      const fault = faultOf(reason);
      if (fault) reportError(fault, { source: "run", surface });
      set({
        preparing: false,
        error: reason instanceof Error ? reason.message : "Files could not be read.",
      });
    }
  };

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * Sets the pipeline to run. Recomputes what Files accepts and the estimate, unless only node
     * positions changed.
     */
    async setPipeline(next: Pipeline) {
      const changed = !pipeline || !sameGraph(pipeline, next);
      pipeline = next;
      pipelineArrived();
      if (!changed) return;
      dropResults();
      await prepare();
    },
    /**
     * Adds files and returns those among them that are refused. The state lists them too, but not
     * yet when a pipeline change overtakes this call. `carried` images came from the page before,
     * where adding them was already counted.
     */
    async addFiles(inputs: InputFile[], { carried = false }: { carried?: boolean } = {}): Promise<RefusedFile[]> {
      const fresh = inputs.filter((input) => !state.files.some((file) => sameFile(file, input)));
      if (fresh.length > 0) dropResults();
      set({ files: [...state.files, ...fresh] });
      // Without a pipeline yet, as when images come along or are dropped as the Studio opens,
      // nothing can be read until there is one.
      if (!pipeline && !carried) await firstPipeline;
      await prepare();
      if (carried) return [];
      // These files only: the state also holds the ones added before.
      const added = await readSources(fresh, state.accepts).catch(() => undefined);
      if (added && fresh.length > 0) {
        track("files_added", {
          surface,
          accepted: added.sources.length,
          refused: added.refused.length,
          refusalCodes: [...new Set(added.refused.map((file) => file.code))],
        });
      }
      const given = await readSources(inputs, state.accepts).catch(() => undefined);
      return given?.refused ?? [];
    },
    async removeFile(relativePath: string) {
      if (state.files.some((file) => file.relativePath === relativePath)) dropResults();
      set({ files: state.files.filter((file) => file.relativePath !== relativePath) });
      await prepare();
    },
    async clearFiles() {
      // Drops the result of any preparation still reading the cleared files.
      preparation += 1;
      set({ files: [], sources: [], refused: [], estimate: null, preparing: false, runKeys: null });
      stats.reset();
    },
    async start(startOptions: StartOptions = {}) {
      if (!pipeline || state.running || state.sources.length === 0) return undefined;
      // Images added while the engine loads are not part of this run.
      const { sources } = state;
      set({ running: true, error: null, runKeys: new Set(sources.map((source) => source.key)) });
      try {
        const result = await execute(pipeline, sources, startOptions);
        set({ running: false, error: result.error ?? null });
        return result;
      } catch (reason) {
        reportError(reason, { source: "run", surface });
        set({
          running: false,
          error: reason instanceof Error ? reason.message : "The run failed.",
        });
        return undefined;
      } finally {
        stats.flush();
        void prepare();
      }
    },
    cancel() {
      controller?.abort();
    },
    /** Stops work and releases workers. The controller stays usable; a new run starts fresh. */
    dispose() {
      controller?.abort();
      host?.pool.dispose();
      host = undefined;
    },
  };

  async function execute(runPipelineNow: Pipeline, sources: SourceItem[], startOptions: StartOptions) {
    const { index } = await engineRuntime();
    controller = new AbortController();
    const settings: PoolSettings = {
      size: state.workers,
      index,
      folders: startOptions.folders,
      singleFileAsIs: startOptions.singleFileAsIs,
      archiveNames: new Map(
        runPipelineNow.nodes
          .filter((node) => node.type === "output")
          .map((node) => [node.id, String(node.settings.archiveName ?? "hexlode")]),
      ),
    };
    // Keeping the pool keeps each worker's codecs loaded; `begin` sends the new run to them.
    if (!host || !samePool(host.settings, settings)) {
      host?.pool.dispose();
      host = {
        pool: createWorkerPoolHost({
          ...settings,
          createWorker: createEngineWorker,
          onFault: (fault) => reportError(fault, { source: "worker", surface }),
        }),
        settings,
      };
    }
    const estimate = state.estimate;
    track("run_started", {
      surface,
      tool,
      builtInTool,
      itemCount: sources.length,
      workers: state.workers,
      estimatedEncodes: estimate?.encodes ?? 0,
      estimatedSeconds: Math.round(estimate?.seconds ?? 0),
      pipeline: pipelineShape(runPipelineNow, registry),
      ...(startOptions.pipelineRuns ? { pipelineRuns: startOptions.pipelineRuns } : {}),
    });
    const autoDownload = new Set(
      runPipelineNow.nodes
        .filter((node) => node.type === "output" && node.settings.autoDownload === true)
        .map((node) => node.id),
    );
    // Several automatic downloads are saved together at the end, as one.
    const together: Delivery[] = [];
    stats.setSourceKeys(sources.map((source) => source.key));
    // An item is done once it reaches an Output node: the one a quick tool names, else any.
    stats.setOutputNodes(
      options.outputNodeId
        ? [options.outputNodeId]
        : runPipelineNow.nodes.filter((node) => registry.get(node.type)?.delivers).map((node) => node.id),
    );
    const result = await runPipeline({
      pipeline: runPipelineNow,
      registry,
      sources,
      host: host.pool,
      signal: controller.signal,
      onEvent: (event) => {
        stats.apply(event);
        if (event.type === "node-item" && event.fault) {
          const nodeType = runPipelineNow.nodes.find((node) => node.id === event.nodeId)?.type;
          reportError(event.fault, { source: "item", surface, nodeType });
        }
        if (event.type !== "delivery-ready") return;
        // A folder delivery was saved as the run wrote it; the others wait for a download.
        if (startOptions.folders?.has(event.nodeId)) trackFolderDelivery(event.delivery);
        else if (autoDownload.size > 1 && autoDownload.has(event.nodeId)) together.push(event.delivery);
        else if (autoDownload.has(event.nodeId)) downloadDelivery(event.delivery, surface, true);
      },
    });
    stats.flush();
    await downloadDeliveries(together, surface, true);
    if (result.fault) reportError(result.fault, { source: "run", surface });
    const snapshot = stats.snapshot();
    const totals = Object.values(snapshot.nodes);
    const outputs = runPipelineNow.nodes.filter((node) => node.type === "output");
    const outputStats = outputs.map((node) => snapshot.nodes[node.id]).filter(Boolean);
    if (result.status === "complete" && estimate) {
      recordRunSpeed(estimate.seconds, result.ms / 1000);
    }
    track("run_finished", {
      surface,
      tool,
      builtInTool,
      status: result.status,
      itemCount: sources.length,
      processed: outputStats.reduce((sum, node) => sum + node.processed, 0),
      skipped: totals.reduce((sum, node) => sum + node.skipped, 0),
      failed: totals.reduce((sum, node) => sum + node.failed, 0),
      cached: totals.reduce((sum, node) => sum + node.cached, 0),
      durationMs: Math.round(result.ms),
      inputBytes: sources.reduce((sum, source) => sum + (source.meta.size ?? 0), 0),
      outputBytes: result.deliveries.reduce((sum, delivery) => sum + delivery.bytes, 0),
      failureCodes: [...snapshot.failureCodes, ...(result.error ? ["run_error"] : [])],
      warningCodes: snapshot.warningCodes,
    });
    return result;
  }

  function trackFolderDelivery(delivery: Delivery) {
    if (delivery.files.length === 0) return;
    track("delivery_downloaded", {
      surface,
      destination: "folder",
      automatic: true,
      fileCount: delivery.files.length,
      bytes: delivery.bytes,
    });
  }
}

export type RunController = ReturnType<typeof createRunController>;

/** Downloads a delivery, on request unless the run does it itself. */
export function downloadDelivery(delivery: Delivery, surface: Surface, automatic = false) {
  if (!delivery.archive) return;
  const name = delivery.archive instanceof File ? delivery.archive.name : "hexlode.zip";
  downloadBlob(delivery.archive, name);
  track("delivery_downloaded", {
    surface,
    destination: delivery.files.length === 1 && !name.endsWith(".zip") ? "file" : "zip",
    automatic,
    fileCount: delivery.files.length,
    bytes: delivery.bytes,
  });
}

/** Downloads what several Outputs made as one file, so the browser does not hold any back. */
export async function downloadDeliveries(deliveries: Delivery[], surface: Surface, automatic = false) {
  const ready = deliveries.filter((delivery) => delivery.archive && delivery.files.length > 0);
  if (ready.length < 2) {
    for (const delivery of ready) downloadDelivery(delivery, surface, automatic);
    return;
  }
  try {
    downloadBlob(await zipDeliveries(ready), "hexlode.zip");
  } catch (reason) {
    reportError(reason, { source: "run", surface });
    // One at a time, though the browser may hold some back, rather than nothing.
    for (const delivery of ready) downloadDelivery(delivery, surface, automatic);
    return;
  }
  track("delivery_downloaded", {
    surface,
    destination: "zip",
    automatic,
    fileCount: ready.reduce((sum, delivery) => sum + delivery.files.length, 0),
    bytes: ready.reduce((sum, delivery) => sum + delivery.bytes, 0),
  });
}

/** Downloads one file of a delivery on request. */
export async function downloadResult(delivery: Delivery, place: number, surface: Surface) {
  const file = await deliveryFile(delivery, place);
  if (!file) return;
  // A name can carry folders inside the ZIP; a download is a plain file.
  downloadBlob(file, delivery.files[place].name.split("/").at(-1) ?? "image");
  track("delivery_downloaded", {
    surface,
    destination: "file",
    automatic: false,
    fileCount: 1,
    bytes: file.size,
  });
}
