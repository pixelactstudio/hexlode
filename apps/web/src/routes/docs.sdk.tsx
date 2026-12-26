import { createFileRoute } from "@tanstack/react-router";

import { SDK_DOC } from "#/features/docs/content";
import { DocPage } from "#/features/docs/doc-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/docs/sdk")({
  head: () => {
    const { meta, links } = pageHead("docs-sdk");
    return { meta: [...meta, { "script:ld+json": breadcrumbData("docs-sdk") }], links };
  },
  component: SdkDocs,
});

function SdkDocs() {
  usePageView({ page: "docs" });
  return <DocPage page="docs-sdk" body={SDK_DOC} />;
}
