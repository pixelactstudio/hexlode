import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const autoTrimEntry = defineEntry({
  type: "auto-trim",
  label: "Auto-trim",
  category: "size",
  description: "Removes plain-colour or transparent borders.",
  schema: z.object({
    /** How far a colour may be from the corner's colour and still count as border, 0 to 100. */
    tolerance: z.number().min(0).max(100).default(10),
    /** Border pixels to keep on every side. */
    padding: z.number().int().min(0).max(1000).default(0),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
