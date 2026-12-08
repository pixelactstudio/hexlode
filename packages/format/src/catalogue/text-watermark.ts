import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { CROP_POSITIONS } from "#/catalogue/crop";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";

const schema = z.object({
  text: z.string().max(200).default("© Your name"),
  position: z.enum(CROP_POSITIONS).default("bottom-right"),
  /** Font size in percent of the image's shorter edge. */
  size: z.number().min(1).max(50).default(4),
  opacity: z.number().min(0).max(100).default(60),
  colour: colour("#ffffff"),
  font: z.enum(["sans-serif", "serif", "monospace"]).default("sans-serif"),
  bold: z.boolean().default(true),
  /** Space between the text and the edge, in percent of the shorter edge. */
  margin: z.number().min(0).max(50).default(3),
  /** Repeat the text across the whole image instead of placing it once. */
  tile: z.boolean().default(false),
  /** Rotation of tiled text in degrees. */
  angle: z.number().min(-90).max(90).default(-30),
});

export type TextWatermarkSettings = z.infer<typeof schema>;

export const textWatermarkEntry = defineEntry({
  type: "text-watermark",
  label: "Text watermark",
  category: "overlay",
  description: "Places text with position, size, opacity and an optional repeated tile.",
  privateSettings: ["text"],
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
