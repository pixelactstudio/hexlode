/// <reference lib="webworker" />
/**
 * An engine worker that crashes on any source item named `crash.*`, as a worker does when a codec
 * aborts or memory runs out. Every other message reaches the real engine worker.
 */
import "#/engine.worker";

const scope = self as unknown as DedicatedWorkerGlobalScope;

// A capturing listener runs before the engine worker's own, so a crashing item never reaches it.
scope.addEventListener(
  "message",
  (event: MessageEvent) => {
    const { data } = event;
    if (data?.type === "source" && String(data.source?.meta?.name).startsWith("crash.")) {
      event.stopImmediatePropagation();
      throw new Error("The worker ran out of memory.");
    }
  },
  { capture: true },
);
