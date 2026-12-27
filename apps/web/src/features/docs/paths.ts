/** The address of every page of the docs, read from their files. For the build and tests only. */
import { readdirSync } from "node:fs";
import { join } from "node:path";

const CONTENT = join(import.meta.dirname, "content");

/** `sdk/index.mdx` is at `/docs/sdk`, and `sdk/styling.mdx` at `/docs/sdk/styling`. */
export const DOC_PATHS = readdirSync(CONTENT, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".mdx"))
  .map((file) =>
    `/docs/${file.replaceAll("\\", "/").replace(/\.mdx$/, "")}`.replace(/\/index$/, ""),
  )
  .toSorted();
