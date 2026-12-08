import { useApi } from "#/features/api/api-context";
import { customNodeLoaderFor } from "#/features/custom-nodes/loaders";
import type { CustomNodeLoader } from "#/features/custom-nodes/loader";

/**
 * The custom node loader for this deployment's API, from the same runtime public config as the
 * API client. Without an API it refuses every custom node with a message naming it. The same
 * loader comes back on every render, so it can be given to controllers created once.
 */
export function useCustomNodeLoader(): CustomNodeLoader {
  const api = useApi();
  return customNodeLoaderFor(api?.baseUrl);
}
