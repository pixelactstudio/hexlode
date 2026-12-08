import { z } from "zod";

import { OUTPUT_PORT, PNG_TYPES } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const optimizePngEntry = defineEntry({
  type: "optimize-png",
  label: "Optimize PNG",
  category: "output",
  description: "Makes PNG files smaller without changing pixels.",
  schema: z.object({
    level: z.number().int().min(0).max(6).default(2),
    interlace: z.boolean().default(false),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => PNG_TYPES,
  produces: () => PNG_TYPES,
});
