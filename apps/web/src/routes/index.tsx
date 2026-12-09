import { createFileRoute } from "@tanstack/react-router";

import { applicationData, pageHead } from "#/features/seo/head";
import { ToolsHome } from "#/features/tools/tools-home";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/")({
  head: () => {
    const { meta, links } = pageHead("home");
    return { meta: [...meta, { "script:ld+json": applicationData() }], links };
  },
  component: Home,
});

function Home() {
  usePageView({ page: "home" });
  return <ToolsHome />;
}
