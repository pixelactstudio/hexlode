import { createFileRoute } from "@tanstack/react-router";

import { notFoundHead } from "#/features/app-shell/not-found-head";
import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { DocPage } from "#/features/docs/docs-page";
import { breadcrumbData, docHead, pageHead } from "#/features/seo/head";

export const Route = createFileRoute("/docs/$")({
  loader: async ({ params: { _splat: slugs = "" } }) => {
    // Loaded here, so the docs' pages stay out of what every other page downloads.
    const [{ docs }, { docsTree }] = await Promise.all([
      import("#/features/docs/source"),
      import("#/features/docs/tree"),
    ]);
    const page = docsTree.getPage(slugs.split("/").filter(Boolean));
    if (!page) return null;
    await docs.getPage(page.path)?.preload();
    const { title, description = "" } = page.data;
    return { file: page.path, path: page.url, title, description };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return notFoundHead();
    if (loaderData.path !== "/docs") return docHead(loaderData);
    const { meta, links } = pageHead("docs");
    return { meta: [...meta, { "script:ld+json": breadcrumbData("docs") }], links };
  },
  component: DocRoute,
});

function DocRoute() {
  const page = Route.useLoaderData();
  if (page) return <DocPage {...page} />;
  return (
    // The docs' layout is a grid, and this is the area its pages go in.
    <div className="[grid-area:main]">
      <NotFoundPage />
    </div>
  );
}
