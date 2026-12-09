/// <reference lib="webworker" />
/**
 * Runs one custom node call: checks a module and reads its manifest, or processes one image. The
 * host starts a fresh worker for every call and stops it after the answer or the time limit, so a
 * module that never returns cannot hold the engine.
 */

import { CustomNodeError, inspectModule, processWithModule } from "@hexlode/core/custom-nodes";
import {
  type CustomNodeWorkerRequest,
  customNodeWorkerRequestSchema,
  type CustomNodeWorkerResponse,
} from "#/custom-node-protocol";
import { fromOwnerPage } from "#/worker-message";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (message: CustomNodeWorkerResponse, transfer: Transferable[] = []) => scope.postMessage(message, transfer);

async function handle(request: CustomNodeWorkerRequest) {
  if (request.type === "inspect") {
    const { sha256, manifest } = await inspectModule(request.bytes);
    post({ type: "inspected", sha256, manifest });
    return;
  }
  const { width, height, data } = await processWithModule(request.module, request.settings, {
    width: request.width,
    height: request.height,
    data: request.data,
  });
  post({ type: "processed", width, height, data }, [data.buffer as ArrayBuffer]);
}

scope.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!fromOwnerPage(event, scope)) return;
  const parsed = customNodeWorkerRequestSchema.safeParse(event.data);
  if (!parsed.success) {
    post({ type: "failed", code: "trap", message: "The custom node worker could not read its task." });
    return;
  }
  handle(parsed.data).catch((reason: unknown) => {
    post({
      type: "failed",
      code: reason instanceof CustomNodeError ? reason.code : "trap",
      message: reason instanceof Error ? reason.message : "The custom node stopped with an error.",
    });
  });
});
