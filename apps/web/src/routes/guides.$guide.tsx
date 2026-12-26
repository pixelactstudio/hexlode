import { createFileRoute } from "@tanstack/react-router";

import { notFoundHead } from "#/features/app-shell/not-found-head";
import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { type GuideSlug, isGuide } from "#/features/docs/constants";
import { GUIDES } from "#/features/docs/content";
import { DocPage } from "#/features/docs/doc-page";
import { breadcrumbData, pageHead } from "#/features/seo/head";
import { usePageView } from "#/features/usage/use-page-view";

export const Route = createFileRoute("/guides/$guide")({
  head: ({ params }) => {
    if (!isGuide(params.guide)) return notFoundHead();
    const page = `guide-${params.guide}` as const;
    const { meta, links } = pageHead(page);
    return { meta: [...meta, { "script:ld+json": breadcrumbData(page) }], links };
  },
  component: GuideRoute,
});

function GuideRoute() {
  const { guide } = Route.useParams();
  return isGuide(guide) ? <Guide slug={guide} /> : <NotFoundPage />;
}

function Guide({ slug }: { slug: GuideSlug }) {
  usePageView({ page: "guide", guide: slug });
  return <DocPage page={`guide-${slug}`} body={GUIDES[slug]} isGuide />;
}
