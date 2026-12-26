import { createFileRoute } from "@tanstack/react-router";

import { notFoundHead } from "#/features/app-shell/not-found-head";
import { NotFoundPage } from "#/features/app-shell/not-found-page";

/**
 * Every address with no page. The build prerenders it at `/404` to `404.html`, which the host serves
 * with status 404. Like the app shell, only the frame is in that file and the browser renders the
 * page, so it hydrates the same at any address.
 */
export const Route = createFileRoute("/$")({
  ssr: false,
  head: notFoundHead,
  component: NotFoundPage,
});
