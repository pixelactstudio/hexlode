import { createFileRoute } from "@tanstack/react-router";

import { GuidesPage } from "#/features/guides/guides-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";

export const Route = createFileRoute("/guides/")({
  head: () => {
    const { meta, links } = pageHead("guides");
    return { meta: [...meta, { "script:ld+json": breadcrumbData("guides") }], links };
  },
  component: GuidesPage,
});
