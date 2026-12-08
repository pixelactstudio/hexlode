import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const text = z.string().max(200).default("");

export const setCopyrightEntry = defineEntry({
  type: "set-copyright",
  label: "Set copyright / author",
  category: "metadata",
  description: "Writes author and copyright fields. Empty fields stay as they are.",
  privateSettings: ["artist", "copyright"],
  schema: z.object({ artist: text, copyright: text }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
