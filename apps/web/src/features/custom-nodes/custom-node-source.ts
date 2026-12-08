import type { CustomNodeSource } from "@hexlode/core/custom-nodes";
import { env } from "#/env";
import { createHubCustomNodeSource } from "#/features/custom-nodes/hub-source";
import { createIndexedDbModuleCache } from "#/features/custom-nodes/module-cache";

/**
 * Where this app gets custom node modules: the Hub behind the API, with a cache in IndexedDB.
 * Without an API there is none, and pipelines that use custom nodes cannot run. Create it once and
 * keep it, so every run shares the cache's open database.
 */
export function createCustomNodeSource(apiUrl: string | undefined = env.VITE_API_URL): CustomNodeSource | null {
  return apiUrl ? createHubCustomNodeSource({ apiUrl, cache: createIndexedDbModuleCache() }) : null;
}
