/**
 * Joins the Studio's parts: the pipeline store, the run controller for the Files node's images,
 * and live previews on the sample image. Plain TypeScript; the page subscribes.
 */

import type { NodeRegistry } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { sameGraph } from "#/features/pipelines/graph";
import {
  createPreviewer,
  type NodePreview,
  type Previewer,
  type SampleInfo,
  type ViewAgainst,
  type ViewMode,
} from "#/features/previews/previewer";
import { PREVIEW_PATIENCE_MS, PREVIEW_THROTTLE_MS } from "#/features/previews/constants";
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
  /** Nodes the render in progress has not reached yet. */
  updating: ReadonlySet<string>;
  error: string | null;
}

const NOT_UPDATING: ReadonlySet<string> = new Set();

/** The node the Viewer shows: the selected one, else what the pipeline ends with. */
export function viewedNode(pipeline: Pipeline, selectedNodeId: string | null) {
  return (
    pipeline.nodes.find((node) => node.id === selectedNodeId) ?? pipeline.nodes.find((node) => node.type === "output")
  );
}

export function createStudioSession(registry: NodeRegistry) {
  const store = createStudioStore(registry);
  const runs = createRunController({ registry, surface: "studio" });
  const settings = readSettings();
  const viewer = createViewerStore({ open: settings.viewerOpen, height: settings.viewerHeight }, (prefs) =>
    writeSettings({ viewerOpen: prefs.open, viewerHeight: prefs.height }),
  );
  /** What the canvas shows of a run, per connection and node. */
  const watch = createRunWatch(runs);
  const listeners = new Set<() => void>();
  let previewer: Previewer | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** The render in progress, and whether it has shown what the user looks at. */
  let rendering: { started: number; seen: boolean } | undefined;
  let previews: PreviewState = { sample: null, sampleFile: null, nodes: {}, updating: NOT_UPDATING, error: null };

  const setPreviews = (changes: Partial<PreviewState>) => {
    previews = { ...previews, ...changes };
    for (const listener of listeners) listener();
  };

  const release = (view: PreviewView | undefined) => {
    if (view?.thumbnail) URL.revokeObjectURL(view.thumbnail);
  };

  const releaseAll = () => {
    for (const view of Object.values(previews.nodes)) release(view);
  };

  /** What the canvas shows for a node: the same object, with the same image, while its output is the same. */
  const viewOf = (preview: NodePreview): PreviewView => {
    const earlier: PreviewView | undefined = previews.nodes[preview.nodeId];
    if (!earlier || !preview.key || earlier.key !== preview.key) {
      release(earlier);
      return { ...preview, thumbnail: preview.thumbnail && URL.createObjectURL(preview.thumbnail) };
    }
    // A step from the cache repeats no warnings, so the ones its first run gave stay.
    if (preview.warnings.length <= earlier.warnings.length && preview.error === earlier.error) return earlier;
    return { ...preview, thumbnail: earlier.thumbnail };
  };

  /** A crashed preview worker is dropped, so the next sample starts a new one. */
  const failed = (reason: unknown, fallback: string) => {
    const error = reason instanceof Error ? reason.message : fallback;
    if (previewer?.failed) {
      previewer.dispose();
      previewer = null;
      releaseAll();
      setPreviews({ sample: null, sampleFile: null, nodes: {}, updating: NOT_UPDATING, error });
    } else {
      setPreviews({ updating: NOT_UPDATING, error });
    }
  };

  const render = async () => {
    const sample = previews.sample;
    if (!previewer || !sample) return;
    const { pipeline, selectedNodeId } = store.getState();
    const focus = viewer.getState().open ? viewedNode(pipeline, selectedNodeId)?.id : undefined;
    const current = { started: performance.now(), seen: false };
    rendering = current;
    setPreviews({ updating: new Set(pipeline.nodes.map((node) => node.id)) });
    try {
      const result = await previewer.render(pipeline, {
        focus,
        onNode(preview) {
          // A sample cleared or replaced meanwhile makes this render stale.
          if (rendering !== current || previews.sample !== sample) return;
          const { nodeId } = preview;
          const view = viewOf(preview);
          // Nothing to draw again, unless the Viewer waits for this node.
          if (view === previews.nodes[nodeId] && nodeId !== focus) return;
          if (nodeId === focus) current.seen = true;
          const updating = new Set(previews.updating);
          updating.delete(nodeId);
          setPreviews({ nodes: { ...previews.nodes, [nodeId]: view }, updating });
        },
      });
      if (!result || rendering !== current || previews.sample !== sample) return;
      const nodes = Object.fromEntries(result.map((preview) => [preview.nodeId, viewOf(preview)]));
      for (const [nodeId, view] of Object.entries(previews.nodes)) if (!nodes[nodeId]) release(view);
      setPreviews({ nodes, updating: NOT_UPDATING, error: null });
    } catch (reason) {
      failed(reason, "Preview failed.");
    } finally {
      if (rendering === current) rendering = undefined;
    }
  };

  /**
   * Renders shortly after a change rather than after the last one, so dragging a slider shows. A
   * render in progress gets time to show the viewed node before the next one replaces it.
   */
  const schedulePreview = (delay = PREVIEW_THROTTLE_MS) => {
    previewTimer ??= setTimeout(() => {
      previewTimer = undefined;
      if (rendering && !rendering.seen && performance.now() - rendering.started < PREVIEW_PATIENCE_MS) {
        schedulePreview(PREVIEW_THROTTLE_MS / 4);
      } else {
        void render();
      }
    }, delay);
  };

  /** The pipeline last given to the run controller. */
  let sentPipeline: Pipeline | undefined;

  const sendPipeline = () => {
    clearTimeout(timer);
    sentPipeline = store.getState().pipeline;
    return runs.setPipeline(sentPipeline);
  };

  /** Previews follow at once; preparing a run waits until the changes stop. */
  const schedule = () => {
    schedulePreview();
    clearTimeout(timer);
    timer = setTimeout(() => void sendPipeline(), PREVIEW_DEBOUNCE_MS);
  };

  /** Whether the pipeline changed since it was last sent, apart from node positions. */
  const unsent = () => !sentPipeline || !sameGraph(store.getState().pipeline, sentPipeline);

  // Dragging a node changes only positions, which neither previews nor runs depend on.
  let lastPipeline = store.getState().pipeline;
  store.subscribe(() => {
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
      releaseAll();
      offered = null;
      setPreviews({ sample: null, sampleFile: null, nodes: {}, updating: NOT_UPDATING, error: null });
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
     * One node's output on the sample at full preview size, as last rendered. Resolves to null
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
      clearTimeout(previewTimer);
      previewTimer = undefined;
      rendering = undefined;
      previewer?.dispose();
      previewer = null;
      runs.dispose();
      watch.dispose();
      if (previews.sampleFile) {
        const file = previews.sampleFile;
        previews = { ...previews, sampleFile: null, sample: null, updating: NOT_UPDATING };
        // Recreate the preview worker with the same sample if the page is still shown.
        queueMicrotask(() => {
          if (listeners.size > 0) void setSample(file, "picked");
        });
      }
    },
  };
}

export type StudioSession = ReturnType<typeof createStudioSession>;
