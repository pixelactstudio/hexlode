import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { OUTPUT_PORT, PDF_TYPES } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";

const schema = z.object({
  /** Paper sizes, or each page the size of its image. */
  pageSize: z.enum(["a4", "letter", "image"]).default("a4"),
  /** Auto turns paper sideways for images wider than tall. */
  orientation: z.enum(["auto", "portrait", "landscape"]).default("auto"),
  margin: z.number().min(0).max(50).default(10),
  /** JPEG files go in as they are. Others are encoded as JPEG, or kept exact as lossless. */
  compression: z.enum(["jpeg", "lossless"]).default("jpeg"),
  quality: z.number().int().min(1).max(100).default(85),
  name: z.string().max(120).default("images"),
});

export type ImagesToPdfSettings = z.infer<typeof schema>;

export const imagesToPdfEntry = defineEntry({
  type: "images-to-pdf",
  label: "Images to PDF",
  category: "output",
  description: "Combines images into one PDF.",
  mode: "all",
  privateSettings: ["name"],
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: () => PDF_TYPES,
});
