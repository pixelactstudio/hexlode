/**
 * Starts an engine worker. The URL names the worker's source beside this file, so the app's
 * bundler finds it, bundles it with the engine and its codecs, and emits it as its own file.
 */
export function createEngineWorker() {
  return new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
}
