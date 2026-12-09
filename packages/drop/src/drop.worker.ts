/// <reference lib="webworker" />
/**
 * The element's engine worker. Runs a pipeline on the dropped files with the browser engine, one
 * file at a time, keeping everything in memory, and sends back the files the Output nodes wrote.
 * Nothing leaves the visitor's device.
 */
import { jsquashCodecs } from "@hexlode/core/codecs";
import {
  createFlowPlan,
  createInlineHost,
  createNameResolver,
  type Delivery,
  filesAccepts,
  type OutputStore,
  type RunEvent,
  runPipeline,
  type SourceItem,
} from "@hexlode/core/engine";
import { fileKind } from "@hexlode/core/file-items";
import { inspectImageHeader } from "@hexlode/core/image-input";
import { imageKind, loadImageItem, prepareSources, type RefusedFile } from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import { isCustomNodeType, type Pipeline } from "@hexlode/format";
import { fromOwnerPage, offscreenTextRenderer } from "@hexlode/host-browser";

import {
  FALLBACK_MIME_TYPE,
  MAX_IMAGE_PIXELS,
  MAX_OUTPUT_BYTES,
  MAX_OUTPUT_FILES,
  OUTPUT_MIME_TYPES,
} from "#/constants";
import { DropError } from "#/errors";
import { describeBytes, type WorkerResponse, workerRequestSchema, type WrittenFile } from "#/validators";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const kinds = { image: imageKind, data: fileKind, document: fileKind };
const MAX_MESSAGE_LENGTH = 300;

let queue = Promise.resolve();

function post(message: WorkerResponse, transfer: Transferable[] = []) {
  scope.postMessage(message, transfer);
}

function shorten(message: string) {
  return message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : message;
}

/** A file the engine would not take, as the element reports it. */
function refusal({ name, code, reason }: RefusedFile) {
  const message = shorten(`${name}: ${reason}`);
  switch (code) {
    case "not_accepted":
    case "unsupported_format":
    case "mime_mismatch":
      return new DropError("file_type", message);
    case "file_too_large":
      return new DropError("file_too_large", message);
    case "invalid_dimensions":
      return new DropError("image_too_large", message);
    case "no_branches":
      return new DropError("pipeline_invalid", "The pipeline's Files node is not connected to anything.");
    default:
      return new DropError("file_unreadable", message);
  }
}

interface Written {
  name: string;
  bytes: Uint8Array;
  source?: number;
}

/** Keeps what Output nodes write, within the limits of one drop. */
function createDropOutputStore() {
  const written = new Map<string, Written[]>();
  let count = 0;
  let bytes = 0;
  let overflow: DropError | undefined;
  const store: OutputStore = {
    write(nodeId, name, data, source) {
      count += 1;
      bytes += data.byteLength;
      if (count > MAX_OUTPUT_FILES) {
        overflow ??= new DropError("too_many_outputs", `The pipeline wrote more than ${MAX_OUTPUT_FILES} files.`);
      } else if (bytes > MAX_OUTPUT_BYTES) {
        overflow ??= new DropError(
          "too_many_outputs",
          `The pipeline wrote more than ${describeBytes(MAX_OUTPUT_BYTES)} of files.`,
        );
      }
      if (overflow) return Promise.reject(overflow);
      written.set(nodeId, [...(written.get(nodeId) ?? []), { name, bytes: data, source }]);
      return Promise.resolve();
    },
    deliver(nodeId) {
      const files = written.get(nodeId) ?? [];
      const delivery: Delivery = {
        nodeId,
        files: files.map(({ name, bytes: data, source }) => ({
          name,
          size: data.byteLength,
          ...(source === undefined ? {} : { source }),
        })),
        bytes: files.reduce((total, file) => total + file.bytes.byteLength, 0),
      };
      return Promise.resolve(delivery);
    },
  };
  return { store, written: (nodeId: string) => written.get(nodeId) ?? [], overflow: () => overflow };
}

function mimeTypeOf(name: string) {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return OUTPUT_MIME_TYPES[extension] ?? FALLBACK_MIME_TYPE;
}

/** The file's own name, without the folders an Output node may put it in. */
function leafName(name: string) {
  return name.replaceAll("\\", "/").split("/").pop() || name;
}

function dimensionsOf(type: string, buffer: ArrayBuffer) {
  if (!type.startsWith("image/")) return {};
  try {
    const { width, height } = inspectImageHeader(buffer, type, buffer.byteLength);
    return width > 0 && height > 0 ? { width, height } : {};
  } catch {
    return {};
  }
}

/** Source items for the dropped files, refusing any the pipeline or the limits do not allow. */
async function sourcesFor(pipeline: Pipeline, files: File[]) {
  let accepts: ReturnType<typeof filesAccepts>;
  try {
    accepts = filesAccepts(pipeline, productRegistry, createFlowPlan(pipeline, productRegistry).filesId);
  } catch {
    throw new DropError("pipeline_invalid", "The pipeline cannot run in this element.");
  }
  const { sources, refused } = await prepareSources(
    files.map((file) => ({ file, relativePath: "" })),
    accepts,
  );
  const [first] = refused;
  if (first) throw refusal(first);
  for (const source of sources) {
    const pixels = (source.meta.width ?? 0) * (source.meta.height ?? 0);
    if (pixels > MAX_IMAGE_PIXELS) {
      throw new DropError(
        "image_too_large",
        shorten(`${source.meta.name}: Choose an image under ${MAX_IMAGE_PIXELS / 1_000_000} megapixels.`),
      );
    }
  }
  return sources.map((source): SourceItem => ({
    ...source,
    load: async () => {
      if (!source.file) throw new Error("The file is missing.");
      return loadImageItem(new Uint8Array(await source.file.arrayBuffer()), source.meta.name);
    },
  }));
}

async function run(id: number, pipeline: Pipeline, files: File[]) {
  if (pipeline.nodes.some((node) => isCustomNodeType(node.type))) {
    throw new DropError(
      "custom_nodes_unsupported",
      "This pipeline uses custom nodes, which this element does not run.",
    );
  }
  const sources = await sourcesFor(pipeline, files);
  const output = createDropOutputStore();
  const host = createInlineHost({
    registry: productRegistry,
    output: output.store,
    services: { codecs: jsquashCodecs, text: offscreenTextRenderer },
    kinds,
  });
  let done = 0;
  const failures: string[] = [];
  const onEvent = (event: RunEvent) => {
    if (event.type === "item-finished") {
      done += 1;
      post({ type: "progress", id, done, total: sources.length });
    } else if (event.type === "node-item" && event.status === "failed") {
      failures.push(event.error ?? "A step of the pipeline failed.");
    }
  };
  const result = await runPipeline({ pipeline, registry: productRegistry, sources, host, onEvent });
  const overflow = output.overflow();
  if (overflow) throw overflow;
  if (result.status !== "complete" || failures.length > 0) {
    throw new DropError(
      "processing_failed",
      shorten(`The images could not be processed: ${failures[0] ?? result.error ?? "the run failed."}`),
    );
  }

  const resolve = createNameResolver();
  const transfer = new Set<ArrayBuffer>();
  const written: WrittenFile[] = [];
  for (const delivery of result.deliveries) {
    for (const file of output.written(delivery.nodeId)) {
      // A buffer can be transferred once; a node that writes the same bytes twice gets a copy.
      const exact =
        file.bytes.buffer instanceof ArrayBuffer &&
        file.bytes.byteOffset === 0 &&
        file.bytes.byteLength === file.bytes.buffer.byteLength &&
        !transfer.has(file.bytes.buffer);
      const buffer = exact ? (file.bytes.buffer as ArrayBuffer) : file.bytes.slice().buffer;
      transfer.add(buffer);
      const name = resolve(leafName(file.name));
      const type = mimeTypeOf(name);
      written.push({
        name,
        type,
        bytes: buffer,
        ...(file.source === undefined ? {} : { source: file.source }),
        ...dimensionsOf(type, buffer),
      });
    }
  }
  post({ type: "done", id, files: written }, [...transfer]);
}

async function handle(data: unknown) {
  const parsed = workerRequestSchema.safeParse(data);
  if (!parsed.success) return;
  const { id, files } = parsed.data;
  try {
    await run(id, parsed.data.pipeline as Pipeline, files);
  } catch (reason) {
    const error =
      reason instanceof DropError
        ? reason
        : new DropError("processing_failed", "The images could not be processed on this device.");
    post({ type: "failed", id, code: error.code, message: shorten(error.message) });
  }
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  queue = queue.then(() => handle(event.data));
});

post({ type: "ready" });
