import { z } from "zod";

import { DEFAULT_TARGET_KILOBYTES, LOSSY_IMAGE_TYPES, OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_IMAGE_TYPES, intersect, itemType, union } from "#/item-types";
import type { ItemType } from "#/types";

const HEIC = new Set<ItemType>(["image:heic"]);
/** With Original, the lossy formats keep theirs. HEIC is lossy too, and becomes JPEG. */
const ORIGINAL_ACCEPTS = union([LOSSY_IMAGE_TYPES, HEIC]);

export const compressToSizeEntry = defineEntry({
  type: "compress-to-size",
  label: "Compress to size",
  category: "output",
  description: "Finds the highest quality that fits a target size such as 200 KB.",
  schema: z.object({
    targetKilobytes: z.number().min(1).max(1_000_000).default(DEFAULT_TARGET_KILOBYTES),
    format: z.enum(["original", "jpeg", "webp", "avif", "jxl"]).default("original"),
  }),
  ports: () => OUTPUT_PORT,
  accepts: (settings) => (settings.format === "original" ? ORIGINAL_ACCEPTS : ALL_IMAGE_TYPES),
  produces: (settings, input) => {
    if (settings.format !== "original") return new Set([itemType("image", settings.format)]);
    const lossy = intersect(input, LOSSY_IMAGE_TYPES);
    return input.has("image:heic") ? union([lossy, new Set(["image:jpeg" as const])]) : lossy;
  },
});
