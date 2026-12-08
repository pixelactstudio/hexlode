import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { MAX_LOGO_BYTES, OUTPUT_PORT } from "#/catalogue/constants";
import { CROP_POSITIONS } from "#/catalogue/crop";
import { defineEntry } from "#/catalogue/define";

/** A logo chosen in the Studio: PNG or WebP bytes in base64. SVG logos are drawn to PNG. */
export const logoSchema = z.object({
  name: z.string().max(200),
  data: z.string().max(Math.ceil(MAX_LOGO_BYTES / 3) * 4),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export type Logo = z.infer<typeof logoSchema>;

export const imageWatermarkEntry = defineEntry({
  type: "image-watermark",
  label: "Image watermark",
  category: "overlay",
  description: "Places a logo (PNG, WebP or SVG) with position, scale and opacity.",
  privateSettings: ["logo"],
  schema: z.object({
    logo: logoSchema.nullable().default(null),
    position: z.enum(CROP_POSITIONS).default("bottom-right"),
    /** Logo width in percent of the image width. */
    scale: z.number().min(1).max(100).default(20),
    opacity: z.number().min(0).max(100).default(80),
    /** Space between the logo and the edge, in percent of the shorter edge. */
    margin: z.number().min(0).max(50).default(3),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
