/// <reference lib="webworker" />
/**
 * An engine worker. Carries source items through the pipeline, one at a time, reading and writing
 * the step cache, output files and waiting items in OPFS.
 */

import { createFlowPlan, flowCombining, type FlowDeps, flowSource, type RunEvent } from "@hexlode/core/engine";
import { appDirectory } from "#/opfs/files";
import { createOpfsOutputSink, createOpfsSpillStore } from "#/opfs/run-stores";
import { createOpfsStepCache } from "#/opfs/step-cache";
import type { Pipeline } from "@hexlode/format";
import { type WorkerRequest, workerRequestSchema, type WorkerResponse } from "#/worker-protocol";
import { fileKind } from "@hexlode/core/file-items";
import { jsquashCodecs } from "@hexlode/core/codecs";
import { imageKind, loadImageItem } from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import { offscreenTextRenderer } from "#/offscreen-text";
import { fromOwnerPage } from "#/worker-message";

const scope = self as unknown as DedicatedWorkerGlobalScope;
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
const post = (message: WorkerResponse) => scope.postMessage(message);
const kinds = { image: imageKind, data: fileKind, document: fileKind };

let current: Omit<FlowDeps, "emit" | "signal"> | undefined;
/** Why the current run could not be set up. Each task of the run fails with it. */
let beginFailure: Error | undefined;
let queue = Promise.resolve();

type BeginRequest = Extract<WorkerRequest, { type: "begin" }>;

async function begin(request: BeginRequest) {
  current = undefined;
  beginFailure = undefined;
  try {
    current = await setUp(request.runId, request.pipeline as Pipeline, request.stepCache);
  } catch (reason) {
    beginFailure = reason instanceof Error ? reason : new Error("The run could not start.");
  }
}

async function setUp(
  runId: string,
  pipeline: Pipeline,
  stepCache: boolean,
): Promise<Omit<FlowDeps, "emit" | "signal">> {
  const root = await appDirectory();
  return {
    plan: createFlowPlan(pipeline, productRegistry),
    services: {
      codecs: jsquashCodecs,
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

async function handle(request: WorkerRequest) {
  if (request.type === "begin") {
    await begin(request);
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
    post({ type: "done", taskId: request.taskId });
  } catch (reason) {
    post({
      type: "failed",
      taskId: request.taskId,
      message: reason instanceof Error ? reason.message : "The worker failed.",
    });
  }
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = workerRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  queue = queue.then(() => handle(parsed.data));
});
