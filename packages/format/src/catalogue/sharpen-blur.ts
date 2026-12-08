import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const percent = (value: number) => z.number().min(0).max(100).default(value);

const schema = z.object({
  effect: z.enum(["sharpen", "blur"]).default("sharpen"),
  /** The blur's standard deviation in pixels. Sharpening works at the scale of this blur. */
  radius: z.number().min(0.5).max(100).default(1),
  /** Sharpening strength in percent of the detail added back. */
  amount: z.number().min(0).max(500).default(100),
  region: z.enum(["whole", "area"]).default("whole"),
  /** The area as percentages of the upright image. */
  area: z.object({ x: percent(25), y: percent(25), width: percent(50), height: percent(50) }).prefault({}),
});

export type SharpenBlurSettings = z.infer<typeof schema>;

export const sharpenBlurEntry = defineEntry({
  type: "sharpen-blur",
  label: "Sharpen / Blur",
  category: "colour",
  description: "Sharpens, or blurs the whole image or a region.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
