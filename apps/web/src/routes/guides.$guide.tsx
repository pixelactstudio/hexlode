import { createFileRoute, notFound } from "@tanstack/react-router";

import { isGuide } from "#/features/docs/constants";
import { GUIDES } from "#/features/docs/content";
import { DocPage } from "#/features/docs/doc-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/guides/$guide")({
  beforeLoad: ({ params }) => {
    if (!isGuide(params.guide)) throw notFound();
  },
  head: ({ params }) => {
    if (!isGuide(params.guide)) return {};
    const page = `guide-${params.guide}` as const;
    const { meta, links } = pageHead(page);
    return { meta: [...meta, { "script:ld+json": breadcrumbData(page) }], links };
  },
  component: Guide,
});

function Guide() {
  const { guide } = Route.useParams();
  // `beforeLoad` has refused every other slug.
  const slug = guide as keyof typeof GUIDES;
  usePageView({ page: "guide", guide: slug });
  return <DocPage page={`guide-${slug}`} body={GUIDES[slug]} isGuide />;
}
