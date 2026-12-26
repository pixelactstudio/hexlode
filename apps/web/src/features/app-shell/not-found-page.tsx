import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Link } from "@astryxdesign/core/Link";

import { PageColumn } from "#/features/app-shell/page-column";
import { SITE_NAME, TITLE_SEPARATOR } from "#/features/seo/constants";

/** The head tags of every address with no page. */
export const notFoundHead = () => ({
  meta: [{ title: `Page not found${TITLE_SEPARATOR}${SITE_NAME}` }, { name: "robots", content: "noindex" }],
});

/** What an address without a page shows: the built `404.html`, and unknown addresses in the app. */
export function NotFoundPage() {
  return (
    <PageColumn>
      <EmptyState
        title="Page not found"
        headingLevel={1}
        description="There is nothing at this address."
        actions={
          <Link href="/" isStandalone>
            Go to the tools
          </Link>
        }
      />
    </PageColumn>
  );
}
