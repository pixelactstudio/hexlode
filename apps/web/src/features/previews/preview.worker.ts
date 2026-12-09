/// <reference lib="webworker" />
/**
 * Renders live previews: runs the pipeline on the sample image and returns a thumbnail per node.
 * Keeps a step cache in memory, so a settings change renders only that node and those after it.
 * Keeps each node's image from the last render, so the Viewer can show one at full size, compare
 * it or diff it without running the pipeline again.
 */

import {
  PREVIEW_CACHE_BUDGET_BYTES,
  PREVIEW_SAMPLE_EDGE,
  PREVIEW_TEXT_CHARACTERS,
  PREVIEW_THUMBNAIL_EDGE,
  PREVIEW_VIEW_EDGE,
} from "#/features/previews/constants";
import {
  createFlowPlan,
  createMemorySpillStore,
  createMemoryStepCache,
  flowCombining,
  flowSource,
  type Item,
} from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { fileBytes, fileKind } from "@hexlode/core/file-items";
import { jsquashCodecs } from "@hexlode/core/codecs";
import {
  asImage,
  type ImageItem,
  imageKind,
  loadImageItem,
  type Pixels,
  pixelsOf,
  scaleDown,
} from "@hexlode/core/images";
import { checkModule, CustomNodeError } from "@hexlode/core/custom-nodes";
import { type CustomNodeDescription, productRegistry, withCustomNodes } from "@hexlode/core/nodes";
import { diffPixels } from "#/features/previews/diff";
import {
  type NodePreview,
  type PreviewRequest,
  type PreviewResponse,
  previewRequestSchema,
} from "#/features/previews/protocol";
import {
  createBrowserCustomNodeService,
  displayBlob,
  fromOwnerPage,
  offscreenTextRenderer,
} from "@hexlode/host-browser";

const scope = self as unknown as DedicatedWorkerGlobalScope;
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker posts to its page, which takes no target origin.
const post = (message: PreviewResponse) => scope.postMessage(message);
const cache = createMemoryStepCache({ budgetBytes: PREVIEW_CACHE_BUDGET_BYTES });
const thumbnails = new Map<string, Blob>();

type ViewRequest = Extract<PreviewRequest, { type: "view" }>;
type RenderRequest = Extract<PreviewRequest, { type: "render" }>;

/**
 * Compiled custom node modules by SHA-256. The page sends each module's bytes once; every render
 * after that names it. Each call still runs in its own worker with a time limit.
 */
const customModules = new Map<string, WebAssembly.Module>();
const customNodeService = createBrowserCustomNodeService({ modules: customModules });
/** Module bytes from renders not compiled yet, also from renders a newer one replaced. */
const arrivedModules = new Map<string, Uint8Array>();

/** Compiles the modules this render brings, checking each hashes to its SHA-256. */
async function customNodesOf(request: RenderRequest): Promise<CustomNodeDescription[]> {
  const described: CustomNodeDescription[] = [];
  for (const node of request.customNodes ?? []) {
    if (!customModules.has(node.sha256)) {
      const bytes = node.module ?? arrivedModules.get(node.sha256);
      if (!bytes) throw new Error("A custom node module did not reach the preview.");
      arrivedModules.delete(node.sha256);
      const { sha256, module } = await checkModule(bytes);
      if (sha256 !== node.sha256) {
        throw new CustomNodeError("hash_mismatch", "A custom node module does not match its SHA-256.");
      }
      customModules.set(sha256, module);
    }
    described.push({ sha256: node.sha256, manifest: node.manifest });
  }
  return described;
}

let sample: { item: ImageItem; key: string } | undefined;
let sampleCounter = 0;
let pendingRender: RenderRequest | undefined;
let pendingView: ViewRequest | undefined;
let busy = false;
let viewing = false;

/** The images of the last finished render: each node's first, and the first on each port. */
let rendered:
  | {
      pipeline: Pipeline;
      filesId: string;
      byNode: Map<string, ImageItem>;
      byPort: Map<string, ImageItem>;
    }
  | undefined;

/**
 * Pixels and display PNGs for the Viewer, by payload. A cached step hands back the same payload,
 * so viewing it again costs nothing, and entries go when the step cache lets the payload go.
 */
const viewPixels = new WeakMap<object, Promise<Pixels>>();
const viewBlobs = new WeakMap<object, Promise<Blob>>();

function remember<T>(map: WeakMap<object, Promise<T>>, key: object, make: () => Promise<T>) {
  let value = map.get(key);
  if (!value) {
    value = make();
    map.set(key, value);
    value.catch(() => map.delete(key));
  }
  return value;
}

async function renderPixels(item: ImageItem, edge: number) {
  const copy: ImageItem = { meta: item.meta, payload: { ...item.payload } };
  return displayBlob(await scaleDown(await pixelsOf(copy, jsquashCodecs), edge, jsquashCodecs));
}

function pixelsForView(item: ImageItem) {
  return remember(viewPixels, item.payload, async () => {
    const copy: ImageItem = { meta: item.meta, payload: { ...item.payload } };
    return scaleDown(await pixelsOf(copy, jsquashCodecs), PREVIEW_VIEW_EDGE, jsquashCodecs);
  });
}

function blobForView(item: ImageItem) {
  return remember(viewBlobs, item.payload, async () => displayBlob(await pixelsForView(item)));
}

async function setSample(file: Blob, name: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let item = await loadImageItem(bytes, name);
  const longest = Math.max(item.meta.width ?? 0, item.meta.height ?? 0);
  if (longest > PREVIEW_SAMPLE_EDGE) {
    const pixels = await scaleDown(await pixelsOf(item, jsquashCodecs), PREVIEW_SAMPLE_EDGE, jsquashCodecs);
    item = {
      meta: { ...item.meta, width: pixels.width, height: pixels.height, size: undefined },
      payload: { pixels, metadata: item.payload.metadata, metadataChanged: true },
    };
  }
  sampleCounter += 1;
  thumbnails.clear();
  cache.clear();
  rendered = undefined;
  sample = { item, key: `sample-${sampleCounter}` };
  return item;
}

async function render(request: RenderRequest): Promise<NodePreview[]> {
  if (!sample) return [];
  const current = sample;
  const pipeline = request.pipeline as unknown as Pipeline;
  const plan = createFlowPlan(pipeline, withCustomNodes(productRegistry, await customNodesOf(request)));
  const previews = new Map<string, NodePreview>();
  const byNode = new Map<string, ImageItem>([[plan.filesId, current.item]]);
  const byPort = new Map<string, ImageItem>();
  const entry = (nodeId: string) => {
    let preview = previews.get(nodeId);
    if (!preview) {
      preview = { nodeId, status: "processed", warnings: [] };
      previews.set(nodeId, preview);
    }
    return preview;
  };
  const deps = {
    plan,
    services: {
      codecs: jsquashCodecs,
      text: offscreenTextRenderer,
      customNodes: customNodeService,
      output: { write: async () => undefined },
    },
    spill: createMemorySpillStore(),
    cache,
    kinds: { image: imageKind, data: fileKind, document: fileKind },
    signal: new AbortController().signal,
    emit: (event: Parameters<Parameters<typeof flowSource>[0]["emit"]>[0]) => {
      if (event.type === "node-item" && (event.status === "skipped" || event.status === "failed")) {
        const preview = entry(event.nodeId);
        if (preview.status === "processed" || preview.status === "cached") {
          if (!preview.thumbnail) preview.status = event.status;
        }
        if (event.error) preview.error = event.error;
      }
      if (event.type === "node-warning") entry(event.nodeId).warnings.push(event.warning.message);
    },
    observe: async (nodeId: string, port: string, item: Item, status: "processed" | "cached") => {
      const preview = entry(nodeId);
      if (item.meta.kind !== "image") {
        if (item.meta.kind === "data") {
          preview.text ??= new TextDecoder().decode(fileBytes(item)).slice(0, PREVIEW_TEXT_CHARACTERS);
        }
        // An image the node also makes describes it better, so it replaces these.
        if (!preview.format) {
          preview.status = status;
          preview.format = item.meta.format;
          preview.size = item.meta.size;
        }
        return;
      }
      const image = asImage(item);
      if (!byPort.has(`${nodeId}:${port}`)) byPort.set(`${nodeId}:${port}`, image);
      if (!byNode.has(nodeId)) byNode.set(nodeId, image);
      if (preview.thumbnail) return;
      preview.status = status;
      preview.format = image.meta.format;
      preview.width = image.meta.width;
      preview.height = image.meta.height;
      preview.size = image.meta.size;
      const key = `${current.key}:${nodeId}:${image.meta.format}:${image.meta.size}:${image.meta.width}x${image.meta.height}:${status === "cached" ? "c" : Math.random()}`;
      let thumbnail = thumbnails.get(key);
      if (!thumbnail) {
        thumbnail = await renderPixels(image, PREVIEW_THUMBNAIL_EDGE);
        if (status === "cached") thumbnails.set(key, thumbnail);
      }
      preview.thumbnail = thumbnail;
    },
  };
  const source = { index: 0, key: current.key, meta: current.item.meta };
  const item: ImageItem = { meta: current.item.meta, payload: { ...current.item.payload } };
  const filesPreview = entry(plan.filesId);
  filesPreview.format = current.item.meta.format;
  filesPreview.width = current.item.meta.width;
  filesPreview.height = current.item.meta.height;
  filesPreview.size = current.item.meta.size;
  filesPreview.thumbnail = await renderPixels(current.item, PREVIEW_THUMBNAIL_EDGE);
  await flowSource(deps, source, async () => item);
  for (const combining of plan.combining) await flowCombining(deps, combining);
  // A sample chosen meanwhile makes these images stale.
  if (sample === current) rendered = { pipeline, filesId: plan.filesId, byNode, byPort };
  return [...previews.values()];
}

/** The image a node's output is set against: the sample, or the first image on its input. */
function referenceOf(request: ViewRequest) {
  if (!rendered) return undefined;
  if (request.against === "sample") return rendered.byNode.get(rendered.filesId);
  const connection = rendered.pipeline.connections.find((candidate) => candidate.target === request.nodeId);
  if (!connection) return undefined;
  return rendered.byPort.get(`${connection.source}:${connection.sourcePort}`) ?? rendered.byNode.get(connection.source);
}

async function view(request: ViewRequest): Promise<PreviewResponse> {
  const base = { type: "view" as const, requestId: request.requestId, nodeId: request.nodeId };
  const shown = rendered?.byNode.get(request.nodeId);
  if (!shown) {
    return {
      ...base,
      error: rendered ? "The sample did not leave this node as an image." : "The preview has not run yet.",
    };
  }
  const image = await blobForView(shown);
  const reference = request.mode === "output" ? undefined : referenceOf(request);
  if (!reference) return { ...base, image };
  if (request.mode === "compare") return { ...base, image, reference: await blobForView(reference) };
  const output = await pixelsForView(shown);
  let against = await pixelsForView(reference);
  const scaled = against.width !== output.width || against.height !== output.height;
  if (scaled) against = await jsquashCodecs.resize(against, output.width, output.height, "triangle");
  const diff = diffPixels(output, against);
  return {
    ...base,
    image,
    reference: await blobForView(reference),
    diff: await displayBlob(diff.pixels),
    changed: diff.changed,
    total: diff.total,
    max: diff.max,
    ...(scaled ? { scaled } : {}),
  };
}

async function pump() {
  if (busy || !pendingRender) return;
  busy = true;
  const request = pendingRender;
  pendingRender = undefined;
  try {
    post({
      type: "render",
      requestId: request.requestId,
      nodes: await render(request),
    });
  } catch (reason) {
    post({
      type: "render",
      requestId: request.requestId,
      nodes: [],
      error: reason instanceof Error ? reason.message : "The preview failed.",
    });
  } finally {
    busy = false;
    void pump();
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

let sampleQueue = Promise.resolve();

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = previewRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  const request = parsed.data;
  if (request.type === "render") {
    // The page sends each module once, so keep it even when a newer render replaces this one.
    for (const node of request.customNodes ?? []) {
      if (node.module && !customModules.has(node.sha256)) arrivedModules.set(node.sha256, node.module);
    }
    if (pendingRender) {
      post({ type: "render", requestId: pendingRender.requestId, nodes: [], superseded: true });
    }
    pendingRender = request;
    sampleQueue = sampleQueue.then(pump);
    return;
  }
  if (request.type === "view") {
    if (pendingView) {
      post({
        type: "view",
        requestId: pendingView.requestId,
        nodeId: pendingView.nodeId,
        superseded: true,
      });
    }
    pendingView = request;
    sampleQueue = sampleQueue.then(() => {
      void pumpView();
    });
    return;
  }
  sampleQueue = sampleQueue.then(async () => {
    try {
      const item = await setSample(request.file, request.name);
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
