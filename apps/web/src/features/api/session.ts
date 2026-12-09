import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useApiConnection } from "#/features/api/api-context";
import { apiQueryKeys } from "#/features/api/query-keys";

/** The person signed in to the API, or null. Hooks that change the session refresh it. */
export function useSession() {
  const { client, baseUrl } = useApiConnection();
  return useQuery({
    queryKey: apiQueryKeys.session(baseUrl),
    queryFn: ({ signal }) => client.session(signal),
    staleTime: 60_000,
    // Signing in can happen in another tab; coming back checks again.
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

/** Forgets everything read as the previous person after signing in or out. */
export function useRefreshSession() {
  const queryClient = useQueryClient();
  const { baseUrl } = useApiConnection();
  return () => queryClient.invalidateQueries({ queryKey: apiQueryKeys.all(baseUrl) });
}
