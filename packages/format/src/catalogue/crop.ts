import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

export const ASPECT_PRESETS = ["1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"] as const;
export const CROP_POSITIONS = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;

export type CropPosition = (typeof CROP_POSITIONS)[number];

/** The aspect and position settings Crop shares with Pad / Extend. */
export const aspectFields = {
  aspect: z.enum([...ASPECT_PRESETS, "custom"]).default("1:1"),
  customWidth: z.number().positive().max(1000).default(1),
  customHeight: z.number().positive().max(1000).default(1),
  position: z.enum(CROP_POSITIONS).default("center"),
};

const schema = z.object(aspectFields);

export type CropSettings = z.infer<typeof schema>;

export const cropEntry = defineEntry({
  type: "crop",
  label: "Crop",
  category: "size",
  description:
    "Crops to an aspect preset (1:1, 4:5, 16:9 and others), from the centre or a chosen position. Turns images upright first.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
