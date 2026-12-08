import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const schema = z.object({
  auto: z.boolean().default(true),
  rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
  flipHorizontal: z.boolean().default(false),
  flipVertical: z.boolean().default(false),
});

export type RotateSettings = z.infer<typeof schema>;

export const rotateEntry = defineEntry({
  type: "rotate",
  label: "Rotate / Flip",
  category: "size",
  description: "Rotates and flips, including automatic rotation from the camera orientation tag.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
