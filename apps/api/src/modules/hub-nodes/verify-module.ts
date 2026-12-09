import { Worker } from "node:worker_threads";

import { CUSTOM_NODE_INSPECT_TIMEOUT_MS, CustomNodeError, type InspectedModule } from "@hexlode/core/custom-nodes";

import { HUB_NODE_INSPECTOR_OLD_GENERATION_MB, HUB_NODE_INSPECTOR_YOUNG_GENERATION_MB } from "../../constants";
import { inspectorReplySchema } from "./inspector-protocol";

/**
 * Runs `inspectModule` on its own thread with a time limit: the module is checked against custom
 * node ABI version 1 and its manifest read, or it is refused with a `CustomNodeError`. A module that
 * runs past the limit is refused with `timeout`. Failures of the thread itself are server errors.
 */
export function inspectModuleIsolated(
  bytes: Uint8Array,
  timeoutMs: number = CUSTOM_NODE_INSPECT_TIMEOUT_MS,
): Promise<InspectedModule> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./inspect.worker.ts", import.meta.url), {
      workerData: bytes,
      // Bounds the thread's JavaScript heap where the runtime supports it. The module's own memory is
      // bounded by the maximum it must declare.
      resourceLimits: {
        maxOldGenerationSizeMb: HUB_NODE_INSPECTOR_OLD_GENERATION_MB,
        maxYoungGenerationSizeMb: HUB_NODE_INSPECTOR_YOUNG_GENERATION_MB,
      },
    });
    let settled = false;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      settle();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new CustomNodeError("timeout", "The module took too long to report its manifest.")));
    }, timeoutMs);
    worker.once("message", (message: unknown) => {
      const reply = inspectorReplySchema.safeParse(message);
      if (!reply.success) {
        finish(() => reject(new Error("The module inspector answered with something unreadable.")));
        return;
      }
      const result = reply.data;
      if (result.ok) finish(() => resolve({ sha256: result.sha256, manifest: result.manifest }));
      else finish(() => reject(new CustomNodeError(result.code, result.message)));
    });
    worker.once("error", (error) => {
      finish(() => reject(error));
    });
    worker.once("exit", () => {
      finish(() => reject(new Error("The module inspector stopped without an answer.")));
    });
  });
}
