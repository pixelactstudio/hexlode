import { createFileRoute } from "@tanstack/react-router";

import { isApiConfigured, useApi } from "#/features/api/api-context";
import { ApiUnavailable } from "#/features/api/api-unavailable";
import { hubHead } from "#/features/hub/head";
import { HubPage } from "#/features/hub/hub-page";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/hub/")({
  loader: async ({ parentMatchPromise }) => {
    const root = await parentMatchPromise;
    return { configured: isApiConfigured(root.loaderData?.apiUrl) };
  },
  head: ({ loaderData }) => hubHead(loaderData?.configured ?? false),
  component: HubRoute,
});

function HubRoute() {
  usePageView({ page: "hub" });
  return useApi() ? <HubPage /> : <ApiUnavailable />;
}
