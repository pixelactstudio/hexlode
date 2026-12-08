import { z } from "zod";

import { MAX_RESIZE_DIMENSION, TEXT_TYPES } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_IMAGE_TYPES, itemType, keptTypes, union } from "#/item-types";
import type { ItemTypeSet } from "#/types";

const schema = z.object({
  widths: z
    .array(z.number().int().min(16).max(MAX_RESIZE_DIMENSION))
    .min(1)
    .max(12)
    .default([480, 960, 1440, 1920]),
  format: z.enum(["original", "webp", "avif", "jpeg", "png"]).default("webp"),
  quality: z.number().int().min(1).max(100).default(80),
  /** The `sizes` attribute: how wide the image shows at each screen width. */
  sizes: z.string().max(300).default("100vw"),
  /** Put before each file name in the snippet, such as `/images/`. */
  path: z.string().max(300).default(""),
});

export type ResponsiveSettings = z.infer<typeof schema>;

export const responsiveSetEntry = defineEntry({
  type: "responsive-set",
  label: "Responsive set",
  category: "output",
  description: "Makes several widths and a ready srcset HTML snippet.",
  privateSettings: ["sizes", "path"],
  schema,
  ports: () => [{ id: "out", label: "Images and HTML" }],
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings, input): ItemTypeSet =>
    union([
      settings.format === "original" ? keptTypes(input) : new Set([itemType("image", settings.format)]),
      TEXT_TYPES,
    ]),
});
