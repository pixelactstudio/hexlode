import { SITE_NAME, TITLE_SEPARATOR } from "#/features/seo/constants";

/** The head tags of every address with no page. */
export const notFoundHead = () => ({
  meta: [{ title: `Page not found${TITLE_SEPARATOR}${SITE_NAME}` }, { name: "robots", content: "noindex" }],
});
