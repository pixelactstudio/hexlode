import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ApiKeyList } from "@hexlode/api-contract/client";

import { useApiConnection } from "#/features/api/api-context";
import { analyticsErrorCode } from "#/features/api/errors";
import { apiQueryKeys } from "#/features/api/query-keys";
import { track } from "#/features/usage/usage";

/** The signed-in person's API keys. */
export function useApiKeys() {
  const { client, baseUrl } = useApiConnection();
  return useQuery({
    queryKey: apiQueryKeys.keys(baseUrl),
    queryFn: ({ signal }) => client.keys.list(signal),
    retry: false,
  });
}

/** Creates an API key; the answer holds the whole key, which the API never shows again. */
export function useCreateApiKey() {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, expiresInDays }: { name: string; expiresInDays: number | null }) =>
      client.keys.create({ name: name.trim(), expiresInDays }),
    onSuccess: (created) => {
      queryClient.setQueryData<ApiKeyList>(apiQueryKeys.keys(baseUrl), (current) =>
        current ? { items: [created.key, ...current.items] } : current,
      );
      track("account_action", { action: "create_key", result: "ok" });
    },
    onError: (reason) => {
      track("account_action", { action: "create_key", result: "error", errorCode: analyticsErrorCode(reason) });
    },
  });
}

/** Revokes an API key; requests signed with it fail from then on. */
export function useRevokeApiKey() {
  const { client, baseUrl } = useApiConnection();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keyId: string) => client.keys.revoke(keyId),
    onSuccess: ({ id }) => {
      queryClient.setQueryData<ApiKeyList>(apiQueryKeys.keys(baseUrl), (current) =>
        current ? { items: current.items.filter((key) => key.id !== id) } : current,
      );
      track("account_action", { action: "revoke_key", result: "ok" });
    },
    onError: (reason) => {
      track("account_action", { action: "revoke_key", result: "error", errorCode: analyticsErrorCode(reason) });
    },
  });
}
