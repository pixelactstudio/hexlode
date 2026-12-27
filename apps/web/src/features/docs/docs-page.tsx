import { DocsBody, DocsDescription, DocsPage, DocsTitle, EditOnGitHub } from "fumadocs-ui/layouts/docs/page";
import { Suspense, use } from "react";

import { REPOSITORY_URL } from "#/features/app-shell/constants";
import { DOCS_SOURCE_PATH } from "#/features/docs/constants";
import { MDX_COMPONENTS } from "#/features/docs/mdx-components";
import { docs } from "#/features/docs/source";
import { usePageView } from "#/features/usage/use-page-view";

interface Page {
  /** Its file in `content`. */
  file: string;
  path: string;
  title: string;
  description: string;
}

function Content({ file, title, description }: Page) {
  const page = docs.getPage(file);
  if (!page) return null;
  const { toc } = use(page.load());
  const Body = page.body;
  return (
    <DocsPage toc={toc}>
      <DocsTitle>{title}</DocsTitle>
      <DocsDescription>{description}</DocsDescription>
      <DocsBody>
        <Body components={MDX_COMPONENTS} />
      </DocsBody>
      <div>
        <EditOnGitHub href={`${REPOSITORY_URL}/edit/main/${DOCS_SOURCE_PATH}/${file}`} />
      </div>
    </DocsPage>
  );
}

/** One page of the docs, from its file in `content`. */
export function DocPage(page: Page) {
  usePageView({ page: "docs", doc: page.path });
  return (
    <Suspense>
      <Content {...page} />
    </Suspense>
  );
}
