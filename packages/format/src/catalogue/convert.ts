import { z } from "zod";

import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_IMAGE_TYPES, itemType, keptTypes, union } from "#/item-types";

const quality = (value: number) => z.number().int().min(1).max(100).default(value);
const subsampling = z.enum(["420", "444"]).default("420");

export const encoderSchemas = {
  jpeg: z
    .object({
      quality: quality(82),
      progressive: z.boolean().default(true),
      chromaSubsampling: subsampling,
    })
    .prefault({}),
  webp: z
    .object({
      quality: quality(82),
      lossless: z.boolean().default(false),
      effort: z.number().int().min(0).max(6).default(4),
      nearLossless: z.number().int().min(0).max(100).default(100),
      sharpYuv: z.boolean().default(false),
    })
    .prefault({}),
  avif: z
    .object({
      quality: quality(60),
      lossless: z.boolean().default(false),
      effort: z.number().int().min(0).max(10).default(4),
      chromaSubsampling: subsampling,
      sharpYuv: z.boolean().default(false),
    })
    .prefault({}),
  jxl: z
    .object({
      quality: quality(80),
      lossless: z.boolean().default(false),
      effort: z.number().int().min(1).max(9).default(7),
      progressive: z.boolean().default(false),
    })
    .prefault({}),
  png: z
    .object({
      optimisationLevel: z.number().int().min(0).max(6).default(2),
      interlace: z.boolean().default(false),
    })
    .prefault({}),
};

const schema = z.object({
  format: z.enum(["original", "jpeg", "png", "webp", "avif", "jxl", "qoi"]).default("webp"),
  /** With Original: pass the item on unchanged when encoding would not make it smaller. */
  keepSmaller: z.boolean().default(false),
  ...encoderSchemas,
});

export type ConvertSettings = z.infer<typeof schema>;

export const convertEntry = defineEntry({
  type: "convert",
  label: "Convert",
  category: "output",
  description: "Encodes to WebP, AVIF, JPEG, JPEG XL, PNG or QOI with the encoder’s real settings.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings, input) =>
    settings.format === "original"
      ? settings.keepSmaller
        ? union([input, keptTypes(input)])
        : keptTypes(input)
      : new Set([itemType("image", settings.format)]),
});
