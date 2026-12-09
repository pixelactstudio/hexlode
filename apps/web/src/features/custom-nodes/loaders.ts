import { inspectModuleInWorker } from "@hexlode/host-browser";

import { createCustomNodeSource } from "#/features/custom-nodes/custom-node-source";
import { type CustomNodeLoader, createCustomNodeLoader } from "#/features/custom-nodes/loader";

const loaders = new Map<string, CustomNodeLoader>();
let offline: CustomNodeLoader | undefined;

/**
 * The custom node loader for an API origin, or for none. One per origin for the life of the page,
 * so every run and preview shares the cache's open database and the modules already checked.
 */
export function customNodeLoaderFor(apiUrl: string | undefined): CustomNodeLoader {
  if (!apiUrl) {
    offline ??= createCustomNodeLoader({ source: null });
    return offline;
  }
  let loader = loaders.get(apiUrl);
  if (!loader) {
    loader = createCustomNodeLoader({
      source: createCustomNodeSource(apiUrl),
      // Reading a manifest runs the module's code, so it happens in a worker that can be stopped.
      inspect: (bytes) => inspectModuleInWorker(bytes),
    });
    loaders.set(apiUrl, loader);
  }
  return loader;
}
