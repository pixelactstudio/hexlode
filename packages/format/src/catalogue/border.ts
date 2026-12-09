import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { OUTPUT_PORT } from "./constants.ts";
import { defineEntry } from "./define.ts";
import { colour } from "./settings.ts";

const schema = z.object({
  /** Border and radius in percent of the shorter edge, or in pixels. */
  unit: z.enum(["percent", "pixels"]).default("percent"),
  border: z.number().min(0).max(1000).default(3),
  borderColour: colour("#ffffff"),
  radius: z.number().min(0).max(1000).default(0),
  /** What shows outside rounded corners. Transparency needs a format that keeps it. */
  corners: z.enum(["transparent", "colour"]).default("transparent"),
  cornerColour: colour("#ffffff"),
});

export type BorderSettings = z.infer<typeof schema>;

export const borderEntry = defineEntry({
  type: "border",
  label: "Border / Rounded corners",
  category: "overlay",
  description: "Adds a frame or rounds the corners.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
