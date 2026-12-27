import { DocsBody, DocsDescription, DocsPage, DocsTitle, EditOnGitHub } from "fumadocs-ui/layouts/docs/page";
import { Suspense, use } from "react";

import { REPOSITORY_URL } from "#/features/app-shell/constants";
import { DOCS_SOURCE_PATH } from "#/features/docs/constants";
import { MDX_COMPONENTS } from "#/features/docs/mdx-components";
import { docs } from "#/features/docs/source";
import { usePageView } from "#/features/usage/use-page-view";

function Content({ file }: { file: string }) {
  const page = docs.getPage(file);
  if (!page) return null;
  const { toc } = use(page.load());
  const Body = page.body;
  return (
    <DocsPage toc={toc}>
      <DocsTitle>{page.title}</DocsTitle>
      <DocsDescription>{page.description}</DocsDescription>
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
export function DocPage({ file, path }: { file: string; path: string }) {
  usePageView({ page: "docs", doc: path });
  return (
    <Suspense>
      <Content file={file} />
    </Suspense>
  );
}
