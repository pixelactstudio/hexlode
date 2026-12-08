/**
 * Starts a worker for one custom node call. The URL names the worker's source beside this file,
 * so the app's bundler emits it as its own file, also when an engine worker starts it.
 */
export function createCustomNodeWorker() {
  return new Worker(new URL("./custom-node.worker.ts", import.meta.url), { type: "module" });
}
