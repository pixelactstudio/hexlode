/// <reference lib="webworker" />
/**
 * An engine worker. Carries source items through the pipeline, one at a time, reading and writing
 * the step cache, output files and waiting items in OPFS.
 */

import {
  createFlowPlan,
  type EngineServices,
  faultOf,
  flowCombining,
  type FlowDeps,
  flowSource,
  type OverlapSignals,
  type RunEvent,
} from "@hexlode/core/engine";
import { browserCodecs } from "#/codecs";
import { createEncodeLending } from "#/encode-lending";
import { appDirectory } from "#/opfs/files";
import { memoryDirectory } from "#/opfs/memory-directory";
import { createOpfsOutputSink, createOpfsSpillStore } from "#/opfs/run-stores";
import { createOpfsStepCache } from "#/opfs/step-cache";
import type { Pipeline } from "@hexlode/format";
import { type LendingReply, type WorkerRequest, workerRequestSchema, type WorkerResponse } from "#/worker-protocol";
import { fileKind } from "@hexlode/core/file-items";
import { jsquashCodecs } from "@hexlode/core/codecs";
import { type Codecs, codecLoadFailed, imageKind, loadImageItem } from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import { offscreenTextRenderer } from "#/offscreen-text";
import { fromOwnerPage } from "#/worker-message";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(message, transfer);
const kinds = { image: imageKind, data: fileKind, document: fileKind };

const lending = createEncodeLending(post, jsquashCodecs.encode);

let current: Omit<FlowDeps, "emit" | "signal"> | undefined;
/** Why the current run could not be set up. Each task of the run fails with it. */
let beginFailure: Error | undefined;
let queue = Promise.resolve();

type BeginRequest = Extract<WorkerRequest, { type: "begin" }>;

async function begin(request: BeginRequest) {
  current = undefined;
  beginFailure = undefined;
  try {
    current = await setUp(request);
  } catch (reason) {
    beginFailure = reason instanceof Error ? reason : new Error("The run could not start.");
  }
}

/** Services whose encodes run on an idle worker when there is one. */
function withLentEncodes(services: EngineServices, signals: OverlapSignals): EngineServices {
  const codecs: Codecs = { ...browserCodecs, encode: lending.encoder(signals) };
  return { ...services, codecs };
}

async function setUp({
  runId,
  pipeline,
  stepCache,
  workers,
  inMemory,
}: BeginRequest): Promise<Omit<FlowDeps, "emit" | "signal">> {
  const root = inMemory ? memoryDirectory() : await appDirectory();
  return {
    plan: createFlowPlan(pipeline as Pipeline, productRegistry),
    services: {
      codecs: browserCodecs,
      text: offscreenTextRenderer,
      output: createOpfsOutputSink(root, runId, (written) => post({ type: "output", written })),
    },
    spill: createOpfsSpillStore(root, runId, (item) =>
      item.meta.kind === "image" ? imageKind.storable(item.payload) : item.payload,
    ),
    cache: stepCache
      ? createOpfsStepCache(root, {
          used: (key) => post({ type: "cache-used", key }),
          stored: (key, bytes, entry) => post({ type: "cache-stored", key, bytes, entry }),
        })
      : undefined,
    kinds,
    // One branch per worker: with every other worker encoding, this one encodes the next itself.
    overlap: workers > 1 ? { limit: workers, services: withLentEncodes } : undefined,
  };
}

function depsFor(taskId: string): FlowDeps {
  if (beginFailure) throw beginFailure;
  if (!current) throw new Error("The run has not started.");
  return {
    ...current,
    signal: new AbortController().signal,
    emit: (event: RunEvent) => post({ type: "event", taskId, event }),
  };
}

type EncodeRequest = Extract<WorkerRequest, { type: "encode" }>;

/** Encodes an image for another worker of the pool. */
async function encodeForAnother({ workId, settings, pixels }: EncodeRequest) {
  const started = performance.now();
  try {
    const bytes = await jsquashCodecs.encode(settings, pixels);
    post({ type: "encoded", workId, bytes, ms: performance.now() - started }, [bytes.buffer as ArrayBuffer]);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "The image could not be encoded.";
    post({ type: "encode-failed", workId, message, fault: faultOf(reason), stale: codecLoadFailed() });
  }
}

async function handle(request: Exclude<WorkerRequest, LendingReply>) {
  if (request.type === "begin") {
    await begin(request);
    return;
  }
  if (request.type === "encode") {
    await encodeForAnother(request);
    return;
  }
  try {
    if (request.type === "source") {
      const { source } = request;
      const load = async () => {
        const bytes = new Uint8Array(await source.file.arrayBuffer());
        return loadImageItem(bytes, source.meta.name);
      };
      await flowSource(depsFor(request.taskId), { ...source, meta: source.meta as never }, load);
    } else {
      await flowCombining(depsFor(request.taskId), request.nodeId);
    }
    post({ type: "done", taskId: request.taskId, stale: codecLoadFailed() });
  } catch (reason) {
    post({
      type: "failed",
      taskId: request.taskId,
      message: reason instanceof Error ? reason.message : "The worker failed.",
      fault: faultOf(reason),
      stale: codecLoadFailed(),
    });
  }
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = workerRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  const request = parsed.data;
  switch (request.type) {
    case "lent":
    case "declined":
    case "encoded":
    case "encode-failed":
      // The flow waiting for this answer holds the queue, so the answer goes past it.
      lending.receive(request);
      break;
    default:
      queue = queue.then(() => handle(request));
  }
});
