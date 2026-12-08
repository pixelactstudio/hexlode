import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { JSON_TYPES, OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const component = z.number().int().min(1).max(9);

export const placeholderEntry = defineEntry({
  type: "placeholder",
  label: "Placeholder",
  category: "output",
  description: "Generates a tiny blurred preview code for websites.",
  schema: z.object({
    /** A tiny WebP as a data URI works in plain HTML; a BlurHash needs a small decoder. */
    method: z.enum(["data-uri", "blurhash"]).default("data-uri"),
    /** Longest edge of the data URI image, in pixels. */
    size: z.number().int().min(4).max(64).default(16),
    componentsX: component.default(4),
    componentsY: component.default(3),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: () => JSON_TYPES,
});
