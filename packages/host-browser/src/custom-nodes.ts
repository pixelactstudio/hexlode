/**
 * Custom nodes in the browser. Every call runs in its own dedicated worker with a time limit; a
 * module that runs past it is stopped with its worker. Modules are compiled once per run and passed
 * to each call's worker, which instantiates them afresh.
 */
import {
  CUSTOM_NODE_INSPECT_TIMEOUT_MS,
  CUSTOM_NODE_TIMEOUT_MS,
  type CustomNodeService,
  CustomNodeError,
  type InspectedModule,
} from "@hexlode/core/custom-nodes";
import {
  type CustomNodeWorkerRequest,
  type CustomNodeWorkerResponse,
  customNodeWorkerResponseSchema,
} from "#/custom-node-protocol";
import { createCustomNodeWorker } from "#/custom-node-worker";

export interface CustomNodeWorkerOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  createWorker?: () => Worker;
}

/** Sends one task to a fresh worker and answers with its reply, stopping the worker either way. */
export function callCustomNodeWorker(
  request: CustomNodeWorkerRequest,
  transfer: Transferable[],
  { timeoutMs, signal, createWorker = createCustomNodeWorker }: CustomNodeWorkerOptions,
): Promise<Exclude<CustomNodeWorkerResponse, { type: "failed" }>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The run was cancelled.", "AbortError"));
      return;
    }
    const worker = createWorker();
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
      settle();
    };
    const onAbort = () => finish(() => reject(new DOMException("The run was cancelled.", "AbortError")));
    const timer = setTimeout(() => {
      const seconds = Math.round(timeoutMs / 100) / 10;
      finish(() => reject(new CustomNodeError("timeout", `The custom node took longer than ${seconds} seconds.`)));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", (event: MessageEvent<unknown>) => {
      const parsed = customNodeWorkerResponseSchema.safeParse(event.data);
      if (!parsed.success) {
        finish(() =>
          reject(new CustomNodeError("bad_output", "The custom node worker answered with something unreadable.")),
        );
        return;
      }
      const message = parsed.data;
      if (message.type === "failed") finish(() => reject(new CustomNodeError(message.code, message.message)));
      else finish(() => resolve(message));
    });
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      finish(() => reject(new CustomNodeError("trap", event.message || "The custom node worker could not start.")));
    });
    worker.postMessage(request, transfer);
  });
}

export interface InspectInWorkerOptions {
  timeoutMs?: number;
  createWorker?: () => Worker;
}

/**
 * `inspectModule` in a worker with a time limit, for `loadCustomNodes`: reading a manifest runs the
 * module's code, which must not be able to freeze the page.
 */
export async function inspectModuleInWorker(
  bytes: Uint8Array,
  { timeoutMs = CUSTOM_NODE_INSPECT_TIMEOUT_MS, createWorker }: InspectInWorkerOptions = {},
): Promise<InspectedModule> {
  const copy = new Uint8Array(bytes);
  const response = await callCustomNodeWorker({ type: "inspect", bytes: copy }, [copy.buffer], {
    timeoutMs,
    createWorker,
  });
  if (response.type !== "inspected")
    throw new CustomNodeError("bad_output", "The custom node worker answered the wrong task.");
  return { sha256: response.sha256, manifest: response.manifest };
}

export interface BrowserCustomNodeServiceOptions {
  /** Compiled modules by SHA-256, checked with `checkModule`. */
  modules: ReadonlyMap<string, WebAssembly.Module>;
  timeoutMs?: number;
  createWorker?: () => Worker;
}

/** The engine's custom node service in the browser: one worker per call, with a time limit. */
export function createBrowserCustomNodeService({
  modules,
  timeoutMs = CUSTOM_NODE_TIMEOUT_MS,
  createWorker,
}: BrowserCustomNodeServiceOptions): CustomNodeService {
  return {
    async process({ sha256, settings, image, signal }) {
      const module = modules.get(sha256);
      if (!module) throw new Error("The module of this custom node was not loaded.");
      // The item's own pixels may still go down other branches, so the worker gets a copy.
      const data = image.data.slice();
      const response = await callCustomNodeWorker(
        { type: "process", module, settings, width: image.width, height: image.height, data },
        [data.buffer],
        { timeoutMs, signal, createWorker },
      );
      if (response.type !== "processed") {
        throw new CustomNodeError("bad_output", "The custom node worker answered the wrong task.");
      }
      return { width: response.width, height: response.height, data: response.data };
    },
  };
}
