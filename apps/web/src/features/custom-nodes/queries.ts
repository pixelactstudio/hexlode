import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { type HubNode, PAGE_LIMIT_MAX } from "@hexlode/api-contract/client";

import { useApiConnection } from "#/features/api/api-context";
import { analyticsErrorCode } from "#/features/api/errors";
import { apiQueryKeys } from "#/features/api/query-keys";
import {
  HUB_NODES_STALE_MS,
  LIBRARY_HUB_NODES,
  OWN_NODES_MAX_PAGES,
  UPLOAD_TIMEOUT_MS,
} from "#/features/custom-nodes/constants";
import { uploadErrorCode } from "#/features/custom-nodes/upload";
import { track } from "#/features/usage/usage";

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
 * The custom nodes the signed-in person published, archived ones included, newest first. Reads up
 * to `OWN_NODES_MAX_PAGES` pages of the largest size.
 */
export function useOwnHubNodes(userId: string) {
  const { client, baseUrl } = useApiConnection();
  return useQuery({
    queryKey: apiQueryKeys.ownHubNodes(baseUrl, userId),
    queryFn: async ({ signal }) => {
      const own: HubNode[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < OWN_NODES_MAX_PAGES; page += 1) {
        const result = await client.hub.nodes.list({ scope: "mine", cursor, limit: PAGE_LIMIT_MAX }, signal);
        own.push(...result.items);
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      return own;
    },
    retry: false,
  });
}

/**
 * Publishes a module to the Hub, then reads the lists that show it again. Counts the upload by its
 * size, setting count and time, never its name or hash.
 */
export function useUploadHubNode() {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (module: File) => {
      const started = performance.now();
      try {
        const node = await client.hub.nodes.upload(module, { timeoutMs: UPLOAD_TIMEOUT_MS });
        track("custom_node_action", {
          action: "upload",
          result: "ok",
          sizeBytes: module.size,
          settingCount: Object.keys(node.manifest.settings.properties).length,
          durationMs: Math.round(performance.now() - started),
        });
        return node;
      } catch (reason) {
        track("custom_node_action", {
          action: "upload",
          result: "error",
          sizeBytes: module.size,
          errorCode: uploadErrorCode(reason),
        });
        throw reason;
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiQueryKeys.hubNodes(baseUrl) }),
  });
}

/**
 * Archives one of the person's custom nodes: it leaves the Hub's list, and pipelines that use it
 * keep working. Their own list shows it archived.
 */
export function useArchiveHubNode(userId: string) {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sha256: string) => client.hub.nodes.archive(sha256),
    onSuccess: (archived) => {
      queryClient.setQueryData<HubNode[]>(apiQueryKeys.ownHubNodes(baseUrl, userId), (current) =>
        current?.map((node) => (node.sha256 === archived.sha256 ? archived : node)),
      );
      track("custom_node_action", { action: "archive", result: "ok" });
      return queryClient.invalidateQueries({ queryKey: apiQueryKeys.hubNodes(baseUrl) });
    },
    onError: (reason) => {
      track("custom_node_action", { action: "archive", result: "error", errorCode: analyticsErrorCode(reason) });
    },
  });
}
