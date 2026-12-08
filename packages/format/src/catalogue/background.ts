import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";

export const backgroundEntry = defineEntry({
  type: "background",
  label: "Background",
  category: "colour",
  description: "Replaces transparency with a colour.",
  schema: z.object({ colour: colour("#ffffff") }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
