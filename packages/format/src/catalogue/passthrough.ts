import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { OUTPUT_PORT } from "./constants.ts";
import { defineEntry } from "./define.ts";

export const inspectEntry = defineEntry({
  type: "inspect",
  label: "Inspect",
  category: "input",
  description: "Shows format, dimensions, size and metadata per item. Passes items through unchanged.",
  schema: z.object({}),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});

export const compareEntry = defineEntry({
  type: "compare",
  label: "Compare",
  category: "output",
  description: "Shows a before and after slider and the size difference. Passes items through.",
  schema: z.object({}),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
