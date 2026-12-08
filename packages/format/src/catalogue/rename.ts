import { z } from "zod";

import { ALL_ITEM_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const RENAME_TOKENS = ["{name}", "{width}", "{height}", "{format}"] as const;

const schema = z.object({
  template: z.string().max(200).default("{name}"),
  lowercase: z.boolean().default(false),
  replaceSpaces: z.boolean().default(false),
});

export type RenameSettings = z.infer<typeof schema>;

export const renameEntry = defineEntry({
  type: "rename",
  label: "Rename",
  category: "output",
  description: "Names files from a template such as {name}-{width}w. Output numbers duplicate names.",
  privateSettings: ["template"],
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_ITEM_TYPES,
  produces: (_settings, input) => input,
});
