import { createFileRoute } from "@tanstack/react-router";

import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { SITE_NAME, TITLE_SEPARATOR } from "#/features/seo/constants";

/**
 * Every address with no page. The build prerenders it at `/404` to `404.html`, which the host serves
 * with status 404. Like the app shell, only the frame is in that file and the browser renders the
 * page, so it hydrates the same at any address.
 */
export const Route = createFileRoute("/$")({
  ssr: false,
  head: () => ({
    meta: [{ title: `Page not found${TITLE_SEPARATOR}${SITE_NAME}` }, { name: "robots", content: "noindex" }],
  }),
  component: NotFoundPage,
});
