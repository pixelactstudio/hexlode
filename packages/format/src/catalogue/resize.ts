import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { DEFAULT_LONGEST_EDGE, MAX_RESIZE_DIMENSION, OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const dimension = (value: number) => z.number().int().min(1).max(MAX_RESIZE_DIMENSION).default(value);

const schema = z.object({
  mode: z.enum(["longestEdge", "width", "height", "percent", "box"]).default("longestEdge"),
  longestEdge: dimension(DEFAULT_LONGEST_EDGE),
  width: dimension(1920),
  height: dimension(1080),
  percent: z.number().min(1).max(1000).default(50),
  fit: z.enum(["fit", "fill", "exact"]).default("fit"),
  method: z.enum(["lanczos3", "mitchell", "catrom", "triangle"]).default("lanczos3"),
  allowUpscale: z.boolean().default(false),
});

export type ResizeSettings = z.infer<typeof schema>;

export const resizeEntry = defineEntry({
  type: "resize",
  label: "Resize",
  category: "size",
  description:
    "Resizes by width, height, percent or longest edge, with fit, fill or exact modes and a choice of resampling method.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
