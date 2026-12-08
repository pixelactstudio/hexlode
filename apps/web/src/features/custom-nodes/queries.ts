import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { type HubNode, PAGE_LIMIT_MAX } from "@hexlode/api-contract/client";

import { useApiConnection } from "#/features/api/api-context";
import { apiQueryKeys } from "#/features/api/query-keys";
import {
  HUB_NODES_STALE_MS,
  LIBRARY_HUB_NODES,
  OWN_NODES_MAX_PAGES,
  UPLOAD_TIMEOUT_MS,
} from "#/features/custom-nodes/constants";

/**
 * Hub custom nodes for the Studio's library, newest first, named like `search` when given. Asks
 * only while `enabled`, so the library reads the Hub once someone looks for custom nodes.
 */
export function useHubNodes(search: string, enabled: boolean) {
  const { client, baseUrl } = useApiConnection();
  const q = search.trim();
  return useQuery({
    queryKey: apiQueryKeys.hubNodeList(baseUrl, { q }),
    queryFn: ({ signal }) => client.hub.nodes.list({ q: q || undefined, limit: LIBRARY_HUB_NODES }, signal),
    enabled,
    staleTime: HUB_NODES_STALE_MS,
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

/**
 * The custom nodes the signed-in person published, newest first. The Hub lists everyone's, so
 * this reads up to `OWN_NODES_MAX_PAGES` pages and keeps theirs.
 */
export function useOwnHubNodes(userId: string) {
  const { client, baseUrl } = useApiConnection();
  return useQuery({
    queryKey: apiQueryKeys.ownHubNodes(baseUrl, userId),
    queryFn: async ({ signal }) => {
      const own: HubNode[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < OWN_NODES_MAX_PAGES; page += 1) {
        const result = await client.hub.nodes.list({ cursor, limit: PAGE_LIMIT_MAX }, signal);
        own.push(...result.items.filter((node) => node.owner.id === userId));
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      return own;
    },
    retry: false,
  });
}

/** Publishes a module to the Hub, then reads the lists that show it again. */
export function useUploadHubNode() {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (module: File) => client.hub.nodes.upload(module, { timeoutMs: UPLOAD_TIMEOUT_MS }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiQueryKeys.hubNodes(baseUrl) }),
  });
}
