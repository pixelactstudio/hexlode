/**
 * The docs' page tree. It is built from an index the build writes in (see `vite.config.ts`), since
 * Fumadocs gives browsers only the pages' text. So links between pages work without a request, and
 * offline.
 */
import { loader } from "fumadocs-core/source";

import type { DocsIndex } from "#/features/docs/types";

declare const HEXLODE_DOCS_INDEX: DocsIndex;

export const docsTree = loader({
  baseUrl: "/docs",
  source: {
    files: [
      ...HEXLODE_DOCS_INDEX.pages.map(({ file, title, description }) => ({
        type: "page" as const,
        path: file,
        data: { title, description },
      })),
      ...HEXLODE_DOCS_INDEX.folders.map(({ file, meta }) => ({ type: "meta" as const, path: file, data: meta })),
    ],
  },
});
