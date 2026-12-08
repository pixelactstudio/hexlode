import type { HubPipeline } from "@hexlode/api-contract/client";

import { SITE_NAME, TITLE_SEPARATOR } from "#/features/seo/constants";
import { absoluteUrl, pageHead, shareCardUrl } from "#/features/seo/head";

const NOINDEX = { name: "robots", content: "noindex" };

/** The Hub list's tags: indexable only where this deployment has an API to list from. */
export function hubHead(configured: boolean) {
  if (!configured) return { meta: [{ title: `Hub${TITLE_SEPARATOR}${SITE_NAME}` }, NOINDEX] };
  return pageHead("hub");
}

/**
 * A Hub pipeline's tags. Search engines may list public pipelines only; unlisted ones, and pages
 * the server could not read, stay out of their index.
 */
export function hubPipelineHead(pipeline: HubPipeline | null) {
  if (!pipeline) return { meta: [{ title: `Hub${TITLE_SEPARATOR}${SITE_NAME}` }, NOINDEX] };
  const title = `${pipeline.title}${TITLE_SEPARATOR}${SITE_NAME}`;
  if (pipeline.visibility !== "public" || pipeline.archivedAt !== null) return { meta: [{ title }, NOINDEX] };
  const url = absoluteUrl(`/hub/${pipeline.slug}`);
  const description =
    pipeline.description ||
    `An image pipeline by ${pipeline.owner.name} in the Hexlode Hub. Run it as a tool in your browser.`;
  const image = shareCardUrl("hub");
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: pipeline.title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { property: "og:image", content: image },
      { name: "twitter:title", content: pipeline.title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: image },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
