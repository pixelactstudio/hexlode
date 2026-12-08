import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const pixelArtEntry = defineEntry({
  type: "pixel-art",
  label: "Pixel-art upscale",
  category: "size",
  description: "Enlarges pixel art 2x to 4x with sharp edges.",
  schema: z.object({
    scale: z.union([z.literal(2), z.literal(3), z.literal(4)]).default(2),
    /** Nearest copies each pixel into a block; smooth also rounds off diagonal steps. */
    method: z.enum(["nearest", "smooth"]).default("nearest"),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
