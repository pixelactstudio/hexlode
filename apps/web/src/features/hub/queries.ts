import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";

import type { HubNode, HubPipeline, HubPipelineStar, HubPipelineVisibility } from "@hexlode/api-contract/client";

import { useApiConnection } from "#/features/api/api-context";
import type { HubListQuery } from "#/features/api/client";
import { ApiError, analyticsErrorCode } from "#/features/api/errors";
import { apiQueryKeys } from "#/features/api/query-keys";
import { HUB_PAGE_SIZE } from "#/features/hub/constants";
import { HubPipelineFileError, toHubPipelineFile } from "#/features/hub/hub-pipeline-file";
import type { NamedPipeline } from "@hexlode/format";
import { track } from "#/features/usage/usage";

type HubSort = NonNullable<HubListQuery["sort"]>;

/** Public Hub pipelines, a page at a time, newest or most starred first, optionally searched. */
export function useHubPipelines({ q, sort }: { q: string; sort: HubSort }) {
  const { client, baseUrl } = useApiConnection();
  const search = q.trim();
  return useInfiniteQuery({
    queryKey: apiQueryKeys.hubList(baseUrl, { q: search, sort }),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const started = performance.now();
      const properties = {
        sort,
        searched: search.length > 0,
        more: pageParam !== undefined,
        durationMs: 0,
      };
      try {
        const page = await client.hub.list(
          { sort, limit: HUB_PAGE_SIZE, ...(search ? { q: search } : {}), ...(pageParam ? { cursor: pageParam } : {}) },
          signal,
        );
        track("hub_listed", {
          ...properties,
          resultCount: page.items.length,
          durationMs: Math.round(performance.now() - started),
        });
        return page;
      } catch (reason) {
        if (!signal.aborted) {
          track("hub_listed", {
            ...properties,
            resultCount: 0,
            durationMs: Math.round(performance.now() - started),
            errorCode: analyticsErrorCode(reason),
          });
        }
        throw reason;
      }
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 30_000,
    retry: 1,
  });
}

/**
 * One Hub pipeline. `initial` is what the page's loader read and `readAt` when; 0 means the server
 * read it without the visitor's cookie, so the browser reads it again for `starredByMe`.
 */
export function useHubPipeline(slug: string, initial: HubPipeline | null, readAt = 0) {
  const { client, baseUrl } = useApiConnection();
  return useQuery({
    queryKey: apiQueryKeys.hubPipeline(baseUrl, slug),
    queryFn: ({ signal }) => client.hub.get(slug, { signal }),
    staleTime: 30_000,
    ...(initial ? { initialData: initial, initialDataUpdatedAt: readAt } : {}),
    retry: (failures, reason) => failures < 1 && !(reason instanceof ApiError && reason.status === 404),
  });
}

/** Stars or unstars a pipeline and keeps the cached pipeline's count in step. */
export function useStarPipeline(pipeline: HubPipeline) {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  const key = apiQueryKeys.hubPipeline(baseUrl, pipeline.slug);
  const { nodeCount } = pipeline;
  return useMutation({
    mutationFn: (starred: boolean) => (starred ? client.hub.star(pipeline.slug) : client.hub.unstar(pipeline.slug)),
    onSuccess: (result: HubPipelineStar, starred) => {
      queryClient.setQueryData<HubPipeline>(key, (current) =>
        current ? { ...current, starredByMe: result.starred, starCount: result.starCount } : current,
      );
      void queryClient.invalidateQueries({ queryKey: [...apiQueryKeys.all(baseUrl), "hub", "list"] });
      track("hub_action", { action: starred ? "star" : "unstar", result: "ok", nodeCount });
    },
    onError: (reason, starred) => {
      track("hub_action", {
        action: starred ? "star" : "unstar",
        result: "error",
        nodeCount,
        errorCode: analyticsErrorCode(reason),
      });
    },
  });
}

/** Copies a pipeline into the signed-in person's own; the fork starts unlisted. */
export function useForkPipeline(pipeline: HubPipeline) {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  const { nodeCount } = pipeline;
  return useMutation({
    mutationFn: () => client.hub.fork(pipeline.slug),
    onSuccess: (fork) => {
      queryClient.setQueryData(apiQueryKeys.hubPipeline(baseUrl, fork.slug), fork);
      track("hub_action", { action: "fork", result: "ok", nodeCount, visibility: fork.visibility });
    },
    onError: (reason) => {
      track("hub_action", {
        action: "fork",
        result: "error",
        nodeCount,
        errorCode: analyticsErrorCode(reason),
      });
    },
  });
}

interface PublishInput {
  named: NamedPipeline;
  title: string;
  description: string;
  visibility: HubPipelineVisibility;
}

/** Publishes a pipeline to the Hub under the signed-in person's name. */
export function usePublishPipeline() {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ named, title, description, visibility }: PublishInput) =>
      client.hub.publish({
        title: title.trim(),
        description: description.trim(),
        visibility,
        pipeline: toHubPipelineFile(named),
      }),
    onSuccess: (published, { named }) => {
      queryClient.setQueryData(apiQueryKeys.hubPipeline(baseUrl, published.slug), published);
      void queryClient.invalidateQueries({ queryKey: [...apiQueryKeys.all(baseUrl), "hub", "list"] });
      track("hub_action", {
        action: "publish",
        result: "ok",
        nodeCount: named.pipeline.nodes.length,
        visibility: published.visibility,
      });
    },
    onError: (reason, { named, visibility }) => {
      track("hub_action", {
        action: "publish",
        result: "error",
        nodeCount: named.pipeline.nodes.length,
        visibility,
        errorCode: reason instanceof HubPipelineFileError ? "too_large" : analyticsErrorCode(reason),
      });
    },
  });
}

/**
 * The Hub's metadata of each custom node by SHA-256, as it arrives: its manifest, without the
 * module. A node the Hub does not answer for is missing from the map.
 */
export function useHubNodeDetails(hashes: readonly string[]): ReadonlyMap<string, HubNode> {
  const { client, baseUrl } = useApiConnection();
  const results = useQueries({
    queries: hashes.map((sha256) => ({
      queryKey: apiQueryKeys.hubNode(baseUrl, sha256),
      queryFn: ({ signal }: { signal: AbortSignal }) => client.hub.nodes.get(sha256, signal),
      // A hash names the same bytes, and so the same manifest, for ever.
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
    })),
  });
  const details = new Map<string, HubNode>();
  for (const result of results) if (result.data) details.set(result.data.sha256, result.data);
  return details;
}
