/** The docs' files as the build reads them. For `vite.config.ts` and tests only. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { DocsIndex } from "#/features/docs/types";

const CONTENT = join(import.meta.dirname, "content");

const files = readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .toSorted();
const read = (file: string) => readFileSync(join(CONTENT, file), "utf8");

/** A line of a page's frontmatter. The docs' tests hold every page to this form. */
const field = (text: string, name: string) => new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1] ?? "";

/** Every page's title and description and every folder's order, which the build writes into the app. */
export const DOCS_INDEX: DocsIndex = {
  pages: files
    .filter((file) => file.endsWith(".mdx"))
    .map((file) => {
      const text = read(file);
      return { file, title: field(text, "title"), description: field(text, "description") };
    }),
  folders: files
    .filter((file) => file.endsWith("meta.json"))
    .map((file) => ({ file, meta: JSON.parse(read(file)) as DocsIndex["folders"][number]["meta"] })),
};

/** The address of every page: `sdk/index.mdx` is at `/docs/sdk`. */
export const DOC_PATHS = DOCS_INDEX.pages.map(({ file }) =>
  `/docs/${file.replace(/\.mdx$/, "")}`.replace(/\/index$/, ""),
);
