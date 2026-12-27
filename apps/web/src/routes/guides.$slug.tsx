import { createFileRoute } from "@tanstack/react-router";

import { notFoundHead } from "#/features/app-shell/not-found-head";
import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { GuidePage } from "#/features/guides/guide-page";
import { guideOf } from "#/features/guides/list";
import { guideHead } from "#/features/seo/head";

export const Route = createFileRoute("/guides/$slug")({
  loader: async ({ params: { slug } }) => {
    const guide = guideOf(slug);
    if (!guide) return null;
    // Loaded here, so the guides' text stays out of what every other page downloads.
    const { guides } = await import("#/features/guides/source");
    await guides.getPage(`${slug}.mdx`)?.preload();
    return guide;
  },
  head: ({ loaderData }) => (loaderData ? guideHead(loaderData) : notFoundHead()),
  component: GuideRoute,
});

function GuideRoute() {
  const guide = Route.useLoaderData();
  return guide ? <GuidePage guide={guide} /> : <NotFoundPage />;
}
