import { createFileRoute } from "@tanstack/react-router";

import { GuidesPage } from "#/features/docs/guides-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/guides/")({
  head: () => {
    const { meta, links } = pageHead("guides");
    return { meta: [...meta, { "script:ld+json": breadcrumbData("guides") }], links };
  },
  component: Guides,
});

function Guides() {
  usePageView({ page: "guides" });
  return <GuidesPage />;
}
