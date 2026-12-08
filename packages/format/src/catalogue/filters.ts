import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";

export const FILTERS = ["grayscale", "sepia", "duotone", "invert"] as const;

export const filtersEntry = defineEntry({
  type: "filters",
  label: "Filters",
  category: "colour",
  description: "Applies grayscale, sepia, duotone or invert.",
  schema: z.object({
    filter: z.enum(FILTERS).default("grayscale"),
    strength: z.number().min(0).max(100).default(100),
    shadows: colour("#1e1b4b"),
    highlights: colour("#fbbf24"),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
