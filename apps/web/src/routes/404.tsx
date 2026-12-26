import { createFileRoute } from "@tanstack/react-router";

import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { SITE_NAME, TITLE_SEPARATOR } from "#/features/seo/constants";

/** Prerendered to `404.html`, which the host serves with status 404 for any address without a file. */
export const Route = createFileRoute("/404")({
  head: () => ({
    meta: [{ title: `Page not found${TITLE_SEPARATOR}${SITE_NAME}` }, { name: "robots", content: "noindex" }],
  }),
  component: NotFoundPage,
});
