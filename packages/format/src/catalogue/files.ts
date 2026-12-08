import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const filesEntry = defineEntry({
  type: "files",
  label: "Files",
  category: "input",
  description: "Takes dropped files or a folder. Starts every pipeline.",
  hasInput: false,
  schema: z.object({}),
  ports: () => OUTPUT_PORT,
  accepts: () => new Set(),
  produces: () => ALL_IMAGE_TYPES,
});
