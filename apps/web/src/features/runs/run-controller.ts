/**
 * Everything a page needs to run a pipeline on the user's files: preparing sources, the estimate,
 * starting and cancelling runs, statistics and deliveries. Plain TypeScript; pages subscribe.
 */

import {
  type Delivery,
  type Estimate,
  estimateRun,
  filesAccepts,
  type NodeRegistry,
  runPipeline,
  type SourceItem,
} from "@hexlode/core/engine";
import {
  ALL_IMAGE_TYPES,
  describeTypes,
  itemType,
  type ItemTypeSet,
  type Pipeline,
  type PipelineRequirements,
} from "@hexlode/format";
import {
  choosePoolSize,
  createWorkerPoolHost,
  deviceProfile,
  type FolderTarget,
  type StepCacheIndex,
} from "@hexlode/host-browser";
import { FORMAT_NAMES, type InputFile, prepareSources, type RefusedFile } from "@hexlode/core/images";
import type { CustomNodeLoader } from "#/features/custom-nodes/loader";
import { customNodeLoaderFor } from "#/features/custom-nodes/loaders";
import { withCustomNodeTypes } from "#/features/custom-nodes/registry";
import { sameGraph } from "#/features/pipelines/graph";
import { recordRunSpeed, speedFactor } from "#/features/runs/calibration";
import { createEngineWorker, engineRuntime } from "#/features/runs/engine-runtime";
import { createRunStats, type RunSnapshot } from "#/features/runs/run-stats";
import type { QUICK_TOOLS, SURFACES } from "#/features/usage/events";
import { pipelineShape } from "#/features/usage/pipeline-shape";
import { track } from "#/features/usage/usage";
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

function sameFile(a: InputFile, b: InputFile) {
  return (
    a.relativePath === b.relativePath && a.file.size === b.file.size && a.file.lastModified === b.file.lastModified
  );
}

type Header = { source: Omit<SourceItem, "index"> } | { refused: RefusedFile };

/**
 * Turns files into source items like `prepareSources`, but reads each file's header once: the
 * result is kept per File object, so a new pipeline or another added file only filters again.
 */
function createSourceReader() {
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
          reason: `No branch takes ${FORMAT_NAMES[format]} images. This pipeline accepts ${describeTypes(accepts)}.`,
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
  /**
   * Loads the custom nodes a pipeline uses before it runs. Without one, a pipeline that uses
   * custom nodes is refused before it starts, with a message naming the node.
   */
  customNodes?: CustomNodeLoader;
}) {
  const { registry, surface, tool, builtInTool } = options;
  const customNodes = options.customNodes ?? customNodeLoaderFor(undefined);
  const stats = createRunStats({ outputNodeId: options.outputNodeId });
  const listeners = new Set<() => void>();
  let pipeline: Pipeline | undefined;
  /** The custom nodes the pipeline's file lists, by SHA-256 and where to get them. */
  let requires: PipelineRequirements | undefined;
  let controller: AbortController | undefined;
  let host: { pool: ReturnType<typeof createWorkerPoolHost>; settings: PoolSettings } | undefined;
  let preparation = 0;
  const readSources = createSourceReader();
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

  /**
   * The registry that describes the pipeline: with its custom nodes once their modules load, or
   * with them unloaded, which is enough to work out what Files accepts. A module that cannot load
   * fails the run when it starts, with the reason.
   */
  const registryFor = async (current: Pipeline) => {
    try {
      return withCustomNodeTypes(registry, await customNodes.forPipeline(current, requires));
    } catch {
      return withCustomNodeTypes(registry);
    }
  };

  const prepare = async () => {
    if (!pipeline) return;
    const current = ++preparation;
    const preparing = pipeline;
    set({ preparing: true });
    const known = await registryFor(preparing);
    if (current !== preparation) return;
    const filesId = filesNodeId(preparing, known);
    const accepts = filesId ? filesAccepts(preparing, known, filesId) : new Set<never>();
    set({ accepts });
    try {
      const { sources, refused } = await readSources(state.files, accepts);
      if (current !== preparation) return;
      const largest = sources.reduce((most, s) => Math.max(most, (s.meta.width ?? 0) * (s.meta.height ?? 0) * 4), 0);
      const workers = choosePoolSize(deviceProfile(largest));
      const { index } = await engineRuntime();
      let estimate: Estimate | null = null;
      try {
        estimate = estimateRun({
          pipeline: preparing,
          registry: known,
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
     * Sets the pipeline to run, with the custom nodes its file lists. Recomputes what Files
     * accepts and the estimate, unless only node positions changed.
     */
    async setPipeline(next: Pipeline, nextRequires?: PipelineRequirements) {
      const changed =
        !pipeline || !sameGraph(pipeline, next) || JSON.stringify(requires) !== JSON.stringify(nextRequires);
      pipeline = next;
      requires = nextRequires;
      if (!changed) return;
      dropResults();
      await prepare();
    },
    async addFiles(inputs: InputFile[]) {
      const fresh = inputs.filter((input) => !state.files.some((file) => sameFile(file, input)));
      if (fresh.length > 0) dropResults();
      set({ files: [...state.files, ...fresh] });
      await prepare();
      track("files_added", {
        surface,
        accepted: state.sources.length,
        refused: state.refused.length,
        refusalCodes: [...new Set(state.refused.map((file) => file.code))],
      });
    },
    async removeFile(relativePath: string) {
      if (state.files.some((file) => file.relativePath === relativePath)) dropResults();
      set({ files: state.files.filter((file) => file.relativePath !== relativePath) });
      await prepare();
    },
    async clearFiles() {
      // Drops the result of any preparation still reading the cleared files.
      preparation += 1;
      set({ files: [], sources: [], refused: [], estimate: null, preparing: false });
      stats.reset();
    },
    async start(startOptions: StartOptions = {}) {
      if (!pipeline || state.running || state.sources.length === 0) return undefined;
      set({ running: true, error: null });
      try {
        const result = await execute(pipeline, startOptions);
        set({ running: false, error: result.error ?? null });
        return result;
      } catch (reason) {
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

  async function execute(runPipelineNow: Pipeline, startOptions: StartOptions) {
    // Every module is loaded and checked before any work starts; one that cannot be fails the run
    // here, with a message naming it.
    const loaded = await customNodes.forPipeline(runPipelineNow, requires);
    const known = withCustomNodeTypes(registry, loaded);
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
        pool: createWorkerPoolHost({ ...settings, createWorker: createEngineWorker }),
        settings,
      };
    }
    const estimate = state.estimate;
    track("run_started", {
      surface,
      tool,
      builtInTool,
      itemCount: state.sources.length,
      workers: state.workers,
      estimatedEncodes: estimate?.encodes ?? 0,
      estimatedSeconds: Math.round(estimate?.seconds ?? 0),
      pipeline: pipelineShape(runPipelineNow, known),
      ...(startOptions.pipelineRuns ? { pipelineRuns: startOptions.pipelineRuns } : {}),
    });
    const autoDownload = new Set(
      runPipelineNow.nodes
        .filter((node) => node.type === "output" && node.settings.autoDownload === true)
        .map((node) => node.id),
    );
    stats.setSourceKeys(state.sources.map((source) => source.key));
    // An item is done once it reaches an Output node: the one a quick tool names, else any.
    stats.setOutputNodes(
      options.outputNodeId
        ? [options.outputNodeId]
        : runPipelineNow.nodes.filter((node) => known.get(node.type)?.delivers).map((node) => node.id),
    );
    const result = await runPipeline({
      pipeline: runPipelineNow,
      registry,
      customNodes: loaded,
      sources: state.sources,
      host: host.pool,
      signal: controller.signal,
      onEvent: (event) => {
        stats.apply(event);
        if (event.type === "delivery-ready" && autoDownload.has(event.nodeId)) {
          void deliver(event.delivery, true);
        }
      },
    });
    stats.flush();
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
      itemCount: state.sources.length,
      processed: outputStats.reduce((sum, node) => sum + node.processed, 0),
      skipped: totals.reduce((sum, node) => sum + node.skipped, 0),
      failed: totals.reduce((sum, node) => sum + node.failed, 0),
      cached: totals.reduce((sum, node) => sum + node.cached, 0),
      durationMs: Math.round(result.ms),
      inputBytes: state.sources.reduce((sum, source) => sum + (source.meta.size ?? 0), 0),
      outputBytes: result.deliveries.reduce((sum, delivery) => sum + delivery.bytes, 0),
      failureCodes: result.error ? ["run_error"] : [],
      warningCodes: snapshot.warningCodes,
    });
    return result;
  }

  async function deliver(delivery: Delivery, automatic: boolean) {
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
}

export type RunController = ReturnType<typeof createRunController>;

/** Downloads a delivery on request. */
export function downloadDelivery(delivery: Delivery, surface: Surface) {
  if (!delivery.archive) return;
  const name = delivery.archive instanceof File ? delivery.archive.name : "hexlode.zip";
  downloadBlob(delivery.archive, name);
  track("delivery_downloaded", {
    surface,
    destination: name.endsWith(".zip") ? "zip" : "file",
    automatic: false,
    fileCount: delivery.files.length,
    bytes: delivery.bytes,
  });
}
