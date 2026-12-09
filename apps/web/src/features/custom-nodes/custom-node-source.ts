import type { CustomNodeSource } from "@hexlode/core/custom-nodes";

import { createHubCustomNodeSource } from "#/features/custom-nodes/hub-source";
import { createIndexedDbModuleCache } from "#/features/custom-nodes/module-cache";

/**
 * Where this app gets custom node modules: the Hub behind the API, with a cache in IndexedDB.
 * Without an API there is none, and pipelines that use custom nodes cannot run. `apiUrl` is the
 * API origin the app's runtime public config names, the same one the API client uses.
 */
export function createCustomNodeSource(apiUrl: string | undefined): CustomNodeSource | null {
  return apiUrl ? createHubCustomNodeSource({ apiUrl, cache: createIndexedDbModuleCache() }) : null;
}
