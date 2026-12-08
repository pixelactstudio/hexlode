/**
 * Joins the Studio's parts: the pipeline store, the run controller for the Files node's images,
 * and live previews on the sample image. Plain TypeScript; the page subscribes.
 */

import type { LoadedCustomNode } from "@hexlode/core/custom-nodes";
import type { NodeRegistry } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import type { CustomNodeLoader } from "#/features/custom-nodes/loader";
import { customNodeLoaderFor } from "#/features/custom-nodes/loaders";
import { sameGraph } from "#/features/pipelines/graph";
import {
  createPreviewer,
  type NodePreview,
  type Previewer,
  type SampleInfo,
  type ViewAgainst,
  type ViewMode,
} from "#/features/previews/previewer";
import { createPreviewWorker } from "#/features/runs/engine-runtime";
import { createRunController, type StartOptions } from "#/features/runs/run-controller";
import { readSettings, writeSettings } from "#/features/settings/settings";
import { PREVIEW_DEBOUNCE_MS } from "#/features/studio/constants";
import { createRunWatch } from "#/features/studio/run-watch";
import { createStudioStore } from "#/features/studio/studio-store";
import { createViewerStore } from "#/features/studio/viewer-store";
import { track } from "#/features/usage/usage";

export interface PreviewView extends Omit<NodePreview, "thumbnail"> {
  thumbnail?: string;
}

export interface PreviewState {
  sample: SampleInfo | null;
  sampleFile: File | null;
  nodes: Record<string, PreviewView>;
  error: string | null;
  /** Why the module of a custom node could not be loaded, by its SHA-256. */
  customNodeErrors: Record<string, string>;
}

/**
 * `customNodes` loads the modules of the custom nodes the pipeline uses, for its runs, its
 * previews and the inspector. Without one, pipelines that use custom nodes cannot run here.
 */
export function createStudioSession(
  registry: NodeRegistry,
  customNodes: CustomNodeLoader = customNodeLoaderFor(undefined),
) {
  const store = createStudioStore(registry);
  const runs = createRunController({ registry, surface: "studio", customNodes });
  const settings = readSettings();
  const viewer = createViewerStore({ open: settings.viewerOpen, height: settings.viewerHeight }, (prefs) =>
    writeSettings({ viewerOpen: prefs.open, viewerHeight: prefs.height }),
  );
  /** What the canvas shows of a run, per connection and node. */
  const watch = createRunWatch(runs);
  const listeners = new Set<() => void>();
  const urls = new Map<Blob, string>();
  let previewer: Previewer | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previews: PreviewState = {
    sample: null,
    sampleFile: null,
    nodes: {},
    error: null,
    customNodeErrors: {},
  };

  const setPreviews = (changes: Partial<PreviewState>) => {
    previews = { ...previews, ...changes };
    for (const listener of listeners) listener();
  };

  const urlOf = (blob: Blob | undefined, keep: Set<Blob>) => {
    if (!blob) return undefined;
    keep.add(blob);
    let url = urls.get(blob);
    if (!url) {
      url = URL.createObjectURL(blob);
      urls.set(blob, url);
    }
    return url;
  };

  const revokeUrls = (keep: Set<Blob> = new Set()) => {
    for (const [blob, url] of urls) {
      if (keep.has(blob)) continue;
      URL.revokeObjectURL(url);
      urls.delete(blob);
    }
  };

  /** A crashed preview worker is dropped, so the next sample starts a new one. */
  const failed = (reason: unknown, fallback: string) => {
    const error = reason instanceof Error ? reason.message : fallback;
    if (previewer?.failed) {
      previewer.dispose();
      previewer = null;
      revokeUrls();
      setPreviews({ sample: null, sampleFile: null, nodes: {}, error });
    } else {
      setPreviews({ error });
    }
  };

  const render = async () => {
    const sample = previews.sample;
    if (!previewer || !sample) return;
    const { pipeline, requires } = store.getState();
    let modules: LoadedCustomNode[];
    try {
      modules = await customNodes.forPipeline(pipeline, requires);
    } catch (reason) {
      setPreviews({ error: reason instanceof Error ? reason.message : "A custom node could not be loaded." });
      return;
    }
    // The previewer may have been dropped while the modules loaded.
    if (!previewer) return;
    try {
      const result = await previewer.render(pipeline, modules);
      // A sample cleared or replaced meanwhile makes this render stale.
      if (!result || previews.sample !== sample) return;
      const keep = new Set<Blob>();
      const nodes: Record<string, PreviewView> = {};
      for (const preview of result) {
        nodes[preview.nodeId] = {
          ...preview,
          thumbnail: urlOf(preview.thumbnail, keep),
        };
      }
      revokeUrls(keep);
      setPreviews({ nodes, error: null });
    } catch (reason) {
      failed(reason, "Preview failed.");
    }
  };

  /** The pipeline last given to the run controller. */
  let sentPipeline: Pipeline | undefined;

  const sendPipeline = () => {
    clearTimeout(timer);
    sentPipeline = store.getState().pipeline;
    void render();
    return runs.setPipeline(sentPipeline, store.getState().requires);
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void sendPipeline(), PREVIEW_DEBOUNCE_MS);
  };

  /** Whether the pipeline changed since it was last sent, apart from node positions. */
  const unsent = () => !sentPipeline || !sameGraph(store.getState().pipeline, sentPipeline);

  /** Modules being loaded to describe their custom nodes, by SHA-256. */
  const describing = new Set<string>();

  /**
   * Loads the modules of custom nodes the store cannot describe yet, such as those of a file just
   * opened, so their settings and connections show. A module that fails is not asked for again
   * here; a run or preview still tries, and says why it fails.
   */
  const describeCustomNodes = () => {
    for (const requirement of store.undescribedCustomNodes()) {
      const { sha256 } = requirement;
      if (describing.has(sha256) || previews.customNodeErrors[sha256]) continue;
      describing.add(sha256);
      customNodes.load(requirement).then(
        (loaded) => {
          describing.delete(sha256);
          store.describeCustomNodes([loaded]);
        },
        (reason: unknown) => {
          describing.delete(sha256);
          const message = reason instanceof Error ? reason.message : "The module could not be loaded.";
          setPreviews({ customNodeErrors: { ...previews.customNodeErrors, [sha256]: message } });
        },
      );
    }
  };

  // Dragging a node changes only positions, which neither previews nor runs depend on.
  let lastPipeline = store.getState().pipeline;
  store.subscribe(() => {
    describeCustomNodes();
    const { pipeline } = store.getState();
    if (sameGraph(pipeline, lastPipeline)) return;
    lastPipeline = pipeline;
    schedule();
  });

  const setSample = async (file: File, source: "first-file" | "picked") => {
    previewer ??= createPreviewer(createPreviewWorker);
    try {
      const sample = await previewer.setSample(file, file.name);
      // A file removed while it was being read does not become the sample.
      if (!runs.getState().files.some((input) => input.file === file)) return;
      setPreviews({ sample, sampleFile: file, error: null });
      track("sample_chosen", { source });
      await render();
    } catch (reason) {
      failed(reason, "This file cannot be a sample.");
    }
  };

  /** The first file last offered as the sample, so a file that fails is tried only once. */
  let offered: File | null = null;

  runs.subscribe(() => {
    const { files, sources } = runs.getState();
    // A sample whose file was removed goes, and the first image takes its place.
    const sampleFile = previews.sampleFile;
    if (sampleFile && !files.some((input) => input.file === sampleFile)) {
      revokeUrls();
      offered = null;
      setPreviews({ sample: null, sampleFile: null, nodes: {}, error: null });
    }
    // The first usable image becomes the sample until the user picks one.
    const first = sources[0]?.file;
    if (first === offered) return;
    offered = first instanceof File ? first : null;
    if (previews.sampleFile || !(first instanceof File)) return;
    void setSample(first, "first-file");
  });

  return {
    store,
    runs,
    viewer,
    watch,
    getPreviews: () => previews,
    /**
     * One node's output on the sample at full preview size, from the last render. Resolves to null
     * without a sample, or when a newer view replaced this one.
     */
    async view(nodeId: string, mode: ViewMode, against: ViewAgainst) {
      if (!previewer || !previews.sample) return null;
      return previewer.view({ nodeId, mode, against });
    },
    subscribePreviews(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSample: (file: File) => setSample(file, "picked"),
    refresh: schedule,
    /** Sends edits still waiting for the debounce, so the run state describes this pipeline. */
    async sync() {
      if (unsent()) await sendPipeline();
    },
    /** Runs the pipeline as it is now, sending edits still waiting for the debounce first. */
    async start(options?: StartOptions) {
      if (unsent()) await sendPipeline();
      return runs.start(options);
    },
    /** Releases workers. The session stays usable, so remounting a component works. */
    dispose() {
      clearTimeout(timer);
      previewer?.dispose();
      previewer = null;
      runs.dispose();
      watch.dispose();
      if (previews.sampleFile) {
        const file = previews.sampleFile;
        previews = { ...previews, sampleFile: null, sample: null };
        // Recreate the preview worker with the same sample if the page is still shown.
        queueMicrotask(() => {
          if (listeners.size > 0) void setSample(file, "picked");
        });
      }
    },
  };
}

export type StudioSession = ReturnType<typeof createStudioSession>;
