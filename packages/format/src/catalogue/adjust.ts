import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { OUTPUT_PORT } from "./constants.ts";
import { defineEntry } from "./define.ts";

const level = z.number().min(-100).max(100).default(0);

export const adjustEntry = defineEntry({
  type: "adjust",
  label: "Adjust",
  category: "colour",
  description: "Changes brightness, contrast, saturation and exposure.",
  schema: z.object({
    brightness: level,
    contrast: level,
    saturation: level,
    exposure: z.number().min(-3).max(3).default(0),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
