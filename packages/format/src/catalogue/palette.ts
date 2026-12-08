import { z } from "zod";

import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_IMAGE_TYPES, typesOf } from "#/item-types";

export const paletteEntry = defineEntry({
  type: "palette",
  label: "Palette",
  category: "output",
  description: "Extracts the main colours as JSON or CSS variables.",
  schema: z.object({
    count: z.number().int().min(1).max(16).default(6),
    format: z.enum(["json", "css"]).default("json"),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings) => typesOf("data", [settings.format === "css" ? "text" : "json"]),
});
