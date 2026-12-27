/** The guides' files as the build reads them. For `vite.config.ts` and tests only. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { READING_SPEED } from "#/features/guides/constants";
import type { Guide } from "#/features/guides/types";
import { frontmatterField as field } from "#/lib/frontmatter";

const CONTENT = join(import.meta.dirname, "content");

/** The order of the list: the first is the large one. */
const ORDER = [
  "jpeg-webp-or-avif",
  "remove-location-from-photos",
  "process-before-upload",
  "open-heic-photos",
  "compress-a-folder",
  "build-a-pipeline",
  "responsive-images",
  "watermark-photos",
  "instagram-carousel",
  "images-in-ci",
];

/** Where a guide stands in the list. One missing from `ORDER` goes last. */
const place = ({ slug }: Guide) => (ORDER.includes(slug) ? ORDER.indexOf(slug) : ORDER.length);

export const GUIDES_INDEX: Guide[] = readdirSync(CONTENT)
  .filter((file) => file.endsWith(".mdx"))
  .map((file) => {
    const text = readFileSync(join(CONTENT, file), "utf8");
    return {
      slug: file.replace(/\.mdx$/, ""),
      title: field(text, "title"),
      description: field(text, "description"),
      topic: field(text, "topic"),
      date: field(text, "date"),
      cover: field(text, "cover"),
      coverAlt: field(text, "coverAlt"),
      steps: field(text, "steps").split(" ").filter(Boolean),
      minutes: Math.max(1, Math.round(text.split(/\s+/).length / READING_SPEED)),
    };
  })
  .toSorted((a, b) => place(a) - place(b));

export const GUIDE_PATHS = GUIDES_INDEX.map(({ slug }) => `/guides/${slug}`);
