/**
 * Previews one image of a tool page: renders the pipeline on it a moment after each change and
 * keeps the last picture until the next one is ready. Plain TypeScript; the stage subscribes.
 */
import type { ItemMeta, NodeRegistry } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { sameGraph } from "#/features/pipelines/graph";
import { PREVIEW_PATIENCE_MS } from "#/features/previews/constants";
import { createPreviewer, type Previewer } from "#/features/previews/previewer";
import { speedFactor } from "#/features/runs/calibration";
import { PREVIEW_DELAY_MS } from "#/features/tool-workspace/constants";
import {
  chooseEdge,
  expectedAt,
  outputFacts,
  type OutputFacts,
  previewPipeline,
  renderMs,
} from "#/features/tool-workspace/preview-plan";

interface PreviewRequest {
  /** The image's key in the run. */
  key: string;
  file: Blob;
  meta: ItemMeta;
  pipeline: Pipeline;
  outputNodeId: string;
  /** The node whose picture the stage shows, or null when it needs only the facts. */
  imageNodeId: string | null;
  /** Never works on more than this, for a stage that shows no file size. */
  largestEdge?: number;
}

interface LivePreviewState {
  /** The image the rest is about. */
  key: string | null;
  /** A newer preview is on its way. */
  working: boolean;
  /** The file a run would save, or null when the pipeline leaves the image out or failed. */
  facts: OutputFacts | null;
  /** An object URL of the picture. */
  image?: string;
  error: string | null;
}

const NOTHING: LivePreviewState = { key: null, working: false, facts: null, image: undefined, error: null };

/** Waits until the browser has decoded a picture, so putting it on the page does not flash. */
async function decoded(url: string) {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    // The stage shows what the browser makes of it.
  }
}

export function createLivePreview({
  registry,
  createWorker,
}: {
  registry: NodeRegistry;
  createWorker: () => Worker;
}) {
  const listeners = new Set<() => void>();
  let state = NOTHING;
  let previewer: Previewer | null = null;
  let wanted: PreviewRequest | null = null;
  let loaded: { key: string; edge: number | null; ready: Promise<unknown> } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts renders, so an older one that finishes late changes nothing. */
  let turn = 0;
  /** When the render in progress started. */
  let started: number | undefined;

  const set = (next: LivePreviewState) => {
    const { image } = state;
    state = next;
    for (const listener of listeners) listener();
    if (image && image !== next.image) URL.revokeObjectURL(image);
  };

  const edgeFor = ({ meta, pipeline, largestEdge }: PreviewRequest) => {
    if (largestEdge === undefined) {
      return chooseEdge(meta, (copy) => renderMs(pipeline, registry, copy, speedFactor()));
    }
    return Math.max(meta.width ?? 0, meta.height ?? 0) > largestEdge ? largestEdge : null;
  };

  /** Gives the worker the image, unless it holds it at this size already. */
  const load = (worker: Previewer, { key, file, meta }: PreviewRequest, edge: number | null) => {
    if (loaded?.key === key && loaded.edge === edge) return loaded.ready;
    const sample = { key, edge, ready: worker.setSample(file, meta.name, { edge }) };
    loaded = sample;
    sample.ready.catch(() => {
      if (loaded === sample) loaded = null;
    });
    return sample.ready;
  };

  const render = async (request: PreviewRequest) => {
    turn += 1;
    const current = turn;
    const isStale = () => current !== turn;
    started = performance.now();
    previewer ??= createPreviewer(createWorker);
    const worker = previewer;
    try {
      const { meta, pipeline, outputNodeId, imageNodeId } = request;
      const edge = edgeFor(request);
      await load(worker, request, edge);
      if (isStale()) return;
      const focus = imageNodeId ?? outputNodeId;
      const nodes = await worker.render(previewPipeline(pipeline, registry, meta, edge), { focus });
      if (!nodes || isStale()) return;
      const output = nodes.find((node) => node.nodeId === outputNodeId);
      const reached = output?.status === "processed" || output?.status === "cached";
      const expected = expectedAt(pipeline, registry, meta, outputNodeId)?.[0];
      const facts = output && reached ? outputFacts({ preview: output, pipeline, expected, meta, edge }) : null;
      const failed = facts ? undefined : nodes.find((node) => node.status === "failed");
      const error = failed ? (failed.error ?? "This image cannot be previewed.") : null;
      const showsImage = imageNodeId !== null && nodes.some((node) => node.nodeId === imageNodeId && node.width);
      if (!showsImage) {
        set({ key: request.key, working: wanted !== request, facts, error });
        return;
      }
      // The facts are ready before the picture, which is drawn at full size.
      set({ ...state, facts, error });
      const view = await worker.view({ nodeId: imageNodeId, mode: "output", against: "sample" });
      if (!view || isStale()) return;
      const image = view.image && URL.createObjectURL(view.image);
      if (image) await decoded(image);
      if (isStale()) {
        if (image) URL.revokeObjectURL(image);
        return;
      }
      set({ key: request.key, working: wanted !== request, facts, image, error: error ?? view.error ?? null });
    } catch (reason) {
      // A crashed worker is dropped, so the next change starts a new one.
      if (worker.failed && previewer === worker) {
        worker.dispose();
        previewer = null;
        loaded = null;
      }
      if (isStale()) return;
      const error = reason instanceof Error ? reason.message : "This image cannot be previewed.";
      set({ key: request.key, working: wanted !== request, facts: null, error });
    } finally {
      if (!isStale()) started = undefined;
    }
  };

  /** Renders what is wanted soon, letting a render that has just begun finish first. */
  const schedule = (delay: number) => {
    timer ??= setTimeout(() => {
      timer = undefined;
      if (started !== undefined && performance.now() - started < PREVIEW_PATIENCE_MS) schedule(PREVIEW_DELAY_MS / 4);
      else if (wanted) void render(wanted);
    }, delay);
  };

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Previews this image with this pipeline. Asking again for the same thing does nothing. */
    show(request: PreviewRequest) {
      const previous = wanted;
      const sameImage = previous?.key === request.key;
      if (previous && sameImage && sameGraph(previous.pipeline, request.pipeline)) return;
      wanted = request;
      if (!sameImage) {
        // Nothing of the previous image may show under the new one.
        turn += 1;
        started = undefined;
        clearTimeout(timer);
        timer = undefined;
      }
      set(sameImage ? { ...state, working: true } : { ...NOTHING, key: request.key, working: true });
      schedule(sameImage ? PREVIEW_DELAY_MS : 0);
    },
    /** Stops the worker. The preview stays usable, so remounting a component works. */
    dispose() {
      clearTimeout(timer);
      timer = undefined;
      started = undefined;
      turn += 1;
      previewer?.dispose();
      previewer = null;
      loaded = null;
      wanted = null;
      set(NOTHING);
    },
  };
}
