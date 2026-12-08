import type { HubListQuery, HubNodeQuery } from "#/features/api/client";

/** Query keys for API data, under the API's address so two APIs never share a cache entry. */
export const apiQueryKeys = {
  all: (baseUrl: string) => ["api", baseUrl] as const,
  session: (baseUrl: string) => ["api", baseUrl, "session"] as const,
  hubList: (baseUrl: string, query: Pick<HubListQuery, "q" | "sort">) =>
    ["api", baseUrl, "hub", "list", query] as const,
  hubPipeline: (baseUrl: string, slug: string) => ["api", baseUrl, "hub", "pipeline", slug] as const,
  keys: (baseUrl: string) => ["api", baseUrl, "keys"] as const,
  hubNodes: (baseUrl: string) => ["api", baseUrl, "hub", "nodes"] as const,
  hubNodeList: (baseUrl: string, query: Pick<HubNodeQuery, "q">) =>
    ["api", baseUrl, "hub", "nodes", "list", query] as const,
  hubNode: (baseUrl: string, sha256: string) => ["api", baseUrl, "hub", "nodes", "detail", sha256] as const,
  ownHubNodes: (baseUrl: string, userId: string) => ["api", baseUrl, "hub", "nodes", "own", userId] as const,
};
