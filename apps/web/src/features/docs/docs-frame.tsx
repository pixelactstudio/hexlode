import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import type { CSSProperties, ReactNode } from "react";

import { HEADER_HEIGHT, PAGE_WIDTH } from "#/features/app-shell/constants";
import { DocsSearch } from "#/features/docs/docs-search";
import { docsTree } from "#/features/docs/tree";

/** The layout is as wide as the site's other pages, and its sticky parts stay under the top bar. */
const SITE_LAYOUT = { "--fd-banner-height": HEADER_HEIGHT, "--fd-layout-width": PAGE_WIDTH } as CSSProperties;

/** What every page of the docs shares: the sidebar with the search, and on phones a bar for both. */
export function DocsFrame({ children }: { children: ReactNode }) {
  return (
    // The site has its own colour mode.
    <RootProvider theme={{ enabled: false }} search={{ SearchDialog: DocsSearch }}>
      <DocsLayout
        tree={docsTree.getPageTree()}
        nav={{ title: "Documentation", url: "/docs" }}
        themeSwitch={{ enabled: false }}
        sidebar={{ collapsible: false }}
        containerProps={{ style: SITE_LAYOUT }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
