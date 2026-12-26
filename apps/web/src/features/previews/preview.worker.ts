/// <reference lib="webworker" />
/**
 * Renders live previews: runs the pipeline on the sample image and posts each node's thumbnail as
 * soon as it is ready. Keeps a step cache in memory, so a settings change renders only that node
 * and those after it. Reads its messages between steps, so a newer render stops an older one, whose
 * finished steps stay cached. Keeps each node's image, so the Viewer can show one at full size,
 * compare it or diff it without running the pipeline again, also during a render.
 */

import {
  PREVIEW_CACHE_BUDGET_BYTES,
  PREVIEW_FULL_CACHE_BUDGET_BYTES,
  PREVIEW_KEPT_THUMBNAILS,
  PREVIEW_KEPT_VIEWS,
  PREVIEW_TEXT_CHARACTERS,
  PREVIEW_THUMBNAIL_EDGE,
  PREVIEW_FULL_VIEW_EDGE,
  PREVIEW_VIEW_EDGE,
} from "#/features/previews/constants";
import { createFlowPlan, createMemoryStepCache, faultOf, type FlowDeps } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { fileBytes, fileKind } from "@hexlode/core/file-items";
import {
  codecLoadFailed,
  asImage,
  displaySize,
  type ImageItem,
  imageKind,
  loadImageItem,
  type Pixels,
  pixelsOf,
  scaleDown,
  uprightPixelsOf,
} from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import { shownBlob } from "#/features/previews/bitmap";
import { diffPixels } from "#/features/previews/diff";
import {
  type NodePreview,
  type PreviewRequest,
  type PreviewResponse,
  previewRequestSchema,
} from "#/features/previews/protocol";
import { type Made, pullPreviews } from "#/features/previews/pull";
import { browserCodecs, fromOwnerPage, offscreenTextRenderer } from "@hexlode/host-browser";

const scope = self as unknown as DedicatedWorkerGlobalScope;
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker posts to its page, which takes no target origin.
const post = (message: PreviewResponse) => scope.postMessage({ ...message, stale: codecLoadFailed() });

type SampleRequest = Extract<PreviewRequest, { type: "sample" }>;
type ViewRequest = Extract<PreviewRequest, { type: "view" }>;
type RenderRequest = Extract<PreviewRequest, { type: "render" }>;

interface ShownImage {
  key: string;
  item: ImageItem;
}

/** The sample and everything made from it, which goes when the next sample arrives. */
interface Sample extends ShownImage {
  /** The longest edge the Viewer shows of this sample's images. */
  viewEdge: number;
  cache: ReturnType<typeof createMemoryStepCache>;
  /** Each node's image from the last render that reached it, and the image it was made from. */
  nodes: Map<string, { output?: ShownImage; input?: ShownImage }>;
  /** Drawn images by item key. */
  pixels: Map<string, Promise<Pixels>>;
  views: Map<string, Promise<Blob>>;
  thumbnails: Map<string, Promise<Blob>>;
}

let sample: Sample | undefined;
let pendingRender: RenderRequest | undefined;
let pendingView: ViewRequest | undefined;
/** Stops the render in progress. */
let running: AbortController | undefined;
let viewing = false;

/** The value kept under the key, made when missing. Over the limit, the one longest unused goes. */
function remember<T>(kept: Map<string, Promise<T>>, limit: number, key: string, make: () => Promise<T>) {
  let value = kept.get(key);
  if (value) {
    kept.delete(key);
  } else {
    value = make();
    value.catch(() => kept.delete(key));
  }
  kept.set(key, value);
  for (const oldest of kept.keys()) {
    if (kept.size <= limit) break;
    kept.delete(oldest);
  }
  return value;
}

/** The image upright, as a browser shows the file, and no larger than the sample's view edge. */
function viewPixels(from: Sample, { key, item }: ShownImage) {
  return remember(from.pixels, PREVIEW_KEPT_VIEWS, key, async () => {
    // Decoding fills in the payload; a copy keeps those pixels out of the step cache.
    const copy: ImageItem = { meta: item.meta, payload: { ...item.payload } };
    return scaleDown(await uprightPixelsOf(copy, browserCodecs), from.viewEdge, browserCodecs);
  });
}

function viewBlob(from: Sample, image: ShownImage) {
  return remember(from.views, PREVIEW_KEPT_VIEWS, image.key, async () => shownBlob(await viewPixels(from, image)));
}

function thumbnailBlob(from: Sample, image: ShownImage) {
  return remember(from.thumbnails, PREVIEW_KEPT_THUMBNAILS, image.key, async () =>
    shownBlob(await scaleDown(await viewPixels(from, image), PREVIEW_THUMBNAIL_EDGE, browserCodecs)),
  );
}

const turns = new MessageChannel();
const waitingTurns: (() => void)[] = [];
turns.port1.addEventListener("message", () => waitingTurns.shift()?.());
turns.port1.start();

/** Lets the messages that arrived meanwhile run. A timer would wait at least 4 ms each time. */
function pause() {
  return new Promise<void>((resolve) => {
    waitingTurns.push(resolve);
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A message port takes no target origin.
    turns.port2.postMessage(null);
  });
}

async function setSample({ file, name, key, edge }: SampleRequest) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let item = await loadImageItem(bytes, name);
  const longest = Math.max(item.meta.width ?? 0, item.meta.height ?? 0);
  if (edge !== null && longest > edge) {
    const pixels = await scaleDown(await pixelsOf(item, browserCodecs), edge, browserCodecs);
    item = {
      meta: { ...item.meta, width: pixels.width, height: pixels.height, size: undefined },
      payload: { pixels, metadata: item.payload.metadata, metadataChanged: true },
    };
  }
  running?.abort();
  sample = {
    item,
    key,
    viewEdge: edge === null ? PREVIEW_FULL_VIEW_EDGE : PREVIEW_VIEW_EDGE,
    cache: createMemoryStepCache({
      budgetBytes: edge === null ? PREVIEW_FULL_CACHE_BUDGET_BYTES : PREVIEW_CACHE_BUDGET_BYTES,
    }),
    nodes: new Map(),
    pixels: new Map(),
    views: new Map(),
    thumbnails: new Map(),
  };
  return item;
}

function imageOf({ key, item }: Made): ShownImage | undefined {
  return item.meta.kind === "image" ? { key, item: asImage(item) } : undefined;
}

/** Names everything the preview shows, such as a snippet and the image beside it. */
function addKey(preview: NodePreview, key: string) {
  preview.key = preview.key ? `${preview.key}+${key}` : key;
}

async function render(request: RenderRequest, signal: AbortSignal): Promise<NodePreview[]> {
  if (!sample) return [];
  const current = sample;
  const pipeline = request.pipeline as unknown as Pipeline;
  const plan = createFlowPlan(pipeline, productRegistry);
  const previews = new Map<string, NodePreview>();
  const images = new Map<string, { output?: ShownImage; input?: ShownImage }>();
  const entry = (nodeId: string) => {
    let preview = previews.get(nodeId);
    if (!preview) {
      preview = { nodeId, status: "processed", warnings: [] };
      previews.set(nodeId, preview);
    }
    return preview;
  };
  const describe = (nodeId: string, image: ShownImage, input?: ShownImage) => {
    const { meta } = image.item;
    images.set(nodeId, { output: image, input });
    Object.assign(entry(nodeId), { format: meta.format, size: meta.size, ...displaySize(meta) });
  };
  const emit: FlowDeps["emit"] = (event) => {
    if (event.type === "node-item" && (event.status === "skipped" || event.status === "failed")) {
      const preview = entry(event.nodeId);
      if (!images.has(event.nodeId) && (preview.status === "processed" || preview.status === "cached")) {
        preview.status = event.status;
      }
      if (event.error) preview.error = event.error;
      if (event.fault) preview.fault = event.fault;
    }
    if (event.type === "node-warning") entry(event.nodeId).warnings.push(event.warning.message);
  };

  describe(plan.filesId, current);
  addKey(entry(plan.filesId), current.key);
  await pullPreviews({
    pipeline,
    plan,
    // The sample itself, so it is decoded once however often the pipeline changes.
    sample: current,
    focus: request.focus,
    pause,
    deps: {
      services: {
        codecs: browserCodecs,
        text: offscreenTextRenderer,
        output: { write: async () => undefined },
      },
      cache: current.cache,
      kinds: { image: imageKind, data: fileKind, document: fileKind },
      signal,
      emit,
    },
    observe(nodeId, made, status, input) {
      const preview = entry(nodeId);
      const image = imageOf(made);
      if (image) {
        if (images.has(nodeId)) return;
        preview.status = status;
        describe(nodeId, image, imageOf(input));
        addKey(preview, made.key);
        return;
      }
      if (made.item.meta.kind === "data" && preview.text === undefined) {
        preview.text = new TextDecoder().decode(fileBytes(made.item)).slice(0, PREVIEW_TEXT_CHARACTERS);
        addKey(preview, made.key);
      }
      // An image the node also makes describes it better, so it replaces these.
      if (!preview.format) {
        preview.status = status;
        preview.format = made.item.meta.format;
        preview.size = made.item.meta.size;
        if (!preview.key) addKey(preview, made.key);
      }
    },
    async ready(nodeId) {
      const preview = previews.get(nodeId);
      const shown = images.get(nodeId);
      if (shown?.output) entry(nodeId).thumbnail = await thumbnailBlob(current, shown.output);
      // A newer render may have reported this node while the thumbnail was drawn.
      if (signal.aborted) return;
      current.nodes.set(nodeId, shown ?? {});
      // Nothing reached this node, so there is nothing to say about it.
      if (preview) post({ type: "node", requestId: request.requestId, node: preview });
    },
  });
  for (const nodeId of current.nodes.keys()) if (!plan.nodes.has(nodeId)) current.nodes.delete(nodeId);
  return [...previews.values()];
}

async function view(request: ViewRequest): Promise<PreviewResponse> {
  const base = { type: "view" as const, requestId: request.requestId, nodeId: request.nodeId };
  const current = sample;
  const node = current?.nodes.get(request.nodeId);
  if (!current || !node?.output) {
    return {
      ...base,
      error: node ? "The sample did not leave this node as an image." : "The preview has not run yet.",
    };
  }
  const image = await viewBlob(current, node.output);
  const reference = request.against === "sample" ? current : node.input;
  if (request.mode === "output" || !reference) return { ...base, image };
  if (request.mode === "compare") return { ...base, image, reference: await viewBlob(current, reference) };
  const output = await viewPixels(current, node.output);
  let against = await viewPixels(current, reference);
  const scaled = against.width !== output.width || against.height !== output.height;
  if (scaled) against = await browserCodecs.resize(against, output.width, output.height, "triangle");
  const diff = diffPixels(output, against);
  return {
    ...base,
    image,
    reference: await viewBlob(current, reference),
    diff: await shownBlob(diff.pixels),
    changed: diff.changed,
    total: diff.total,
    max: diff.max,
    ...(scaled ? { scaled } : {}),
  };
}

let sampleQueue = Promise.resolve();

/** Renders the latest request once the samples before it are in. */
function queueRender() {
  sampleQueue = sampleQueue.then(() => {
    void pump();
  });
}

/** A render that was stopped is not answered; the page has already let it go. */
async function pump() {
  if (running || !pendingRender) return;
  const request = pendingRender;
  pendingRender = undefined;
  const controller = new AbortController();
  running = controller;
  try {
    const nodes = await render(request, controller.signal);
    if (!controller.signal.aborted) post({ type: "render", requestId: request.requestId, nodes });
  } catch (reason) {
    if (!controller.signal.aborted) {
      post({
        type: "render",
        requestId: request.requestId,
        nodes: [],
        error: reason instanceof Error ? reason.message : "The preview failed.",
        fault: faultOf(reason),
      });
    }
  } finally {
    running = undefined;
    queueRender();
  }
}

/** Answers the latest view request. Views wait for the sample, not for renders in progress. */
async function pumpView() {
  if (viewing || !pendingView) return;
  viewing = true;
  const request = pendingView;
  pendingView = undefined;
  try {
    post(await view(request));
  } catch (reason) {
    post({
      type: "view",
      requestId: request.requestId,
      nodeId: request.nodeId,
      error: reason instanceof Error ? reason.message : "The view failed.",
    });
  } finally {
    viewing = false;
    void pumpView();
  }
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = previewRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  const request = parsed.data;
  if (request.type === "ping") {
    post({ type: "ping", requestId: request.requestId });
    return;
  }
  if (request.type === "render") {
    pendingRender = request;
    running?.abort();
    queueRender();
    return;
  }
  if (request.type === "view") {
    pendingView = request;
    sampleQueue = sampleQueue.then(() => {
      void pumpView();
    });
    return;
  }
  sampleQueue = sampleQueue.then(async () => {
    try {
      const item = await setSample(request);
      post({
        type: "sample",
        requestId: request.requestId,
        name: request.name,
        width: item.meta.source.width,
        height: item.meta.source.height,
        format: item.meta.format,
      });
    } catch (reason) {
      post({
        type: "sample",
        requestId: request.requestId,
        error: reason instanceof Error ? reason.message : "This file cannot be used as a sample.",
      });
    }
  });
});
