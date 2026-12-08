import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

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
