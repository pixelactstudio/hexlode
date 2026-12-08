import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { aspectFields } from "#/catalogue/crop";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";

const schema = z.object({
  ...aspectFields,
  fill: z.enum(["colour", "blur"]).default("colour"),
  colour: colour("#ffffff"),
  /** Space kept around the image on every side, in percent of its longer edge. */
  margin: z.number().min(0).max(50).default(0),
});

export type PadSettings = z.infer<typeof schema>;

export const padEntry = defineEntry({
  type: "pad",
  label: "Pad / Extend",
  category: "size",
  description:
    "Adds space to reach an aspect ratio, and an optional margin, filled with a colour or a blurred copy of the image.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
