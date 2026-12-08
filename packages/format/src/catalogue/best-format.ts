import { z } from "zod";

import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_IMAGE_TYPES, typesOf, union } from "#/item-types";

export const CANDIDATE_FORMATS = ["webp", "avif", "jpeg", "jxl", "png"] as const;

const schema = z.object({
  formats: z.array(z.enum(CANDIDATE_FORMATS)).min(1).max(5).default(["webp", "avif"]),
  /** Quality for the lossy formats. PNG is always lossless. */
  quality: z.number().int().min(1).max(100).default(75),
  /** Also consider the file as it arrived, and keep it when nothing beats it. */
  keepOriginal: z.boolean().default(false),
});

export type BestFormatSettings = z.infer<typeof schema>;

/** The candidate formats, each once. */
export function uniqueFormats(settings: BestFormatSettings) {
  return [...new Set(settings.formats)];
}

export const bestFormatEntry = defineEntry({
  type: "best-format",
  label: "Best format",
  category: "output",
  description: "Encodes several formats and keeps the smallest.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings, input) => {
    const encoded = typesOf("image", uniqueFormats(settings));
    return settings.keepOriginal ? union([encoded, input]) : encoded;
  },
});
