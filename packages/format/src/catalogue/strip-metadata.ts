import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const stripMetadataEntry = defineEntry({
  type: "strip-metadata",
  label: "Strip metadata",
  category: "metadata",
  description: "Removes all metadata, only location data, or everything except copyright.",
  schema: z.object({
    mode: z.enum(["all", "location", "copyright"]).default("all"),
    keepColourProfile: z.boolean().default(true),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
