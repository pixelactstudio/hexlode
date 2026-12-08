import { z } from "zod";

import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { colour } from "#/catalogue/settings";
import { ALL_IMAGE_TYPES, itemType } from "#/item-types";

const schema = z.object({
  columns: z.number().int().min(1).max(20).default(4),
  /** The side of each square cell, in pixels. */
  cell: z.number().int().min(16).max(1024).default(320),
  gap: z.number().int().min(0).max(200).default(8),
  /** Images fit inside their cell, or fill it and lose their edges. */
  fit: z.enum(["contain", "cover"]).default("contain"),
  background: colour("#ffffff"),
  /** Writes each file name under its image. */
  labels: z.boolean().default(false),
  /** Rows per sheet before a new sheet starts. 0 fits as many as the size limits allow. */
  rows: z.number().int().min(0).max(1000).default(0),
  format: z.enum(["jpeg", "png", "webp"]).default("jpeg"),
  name: z.string().max(120).default("contact-sheet"),
});

export type ContactSheetSettings = z.infer<typeof schema>;

export const contactSheetEntry = defineEntry({
  type: "contact-sheet",
  label: "Contact sheet",
  category: "output",
  description: "Combines many images into one grid image.",
  mode: "all",
  privateSettings: ["name"],
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings) => new Set([itemType("image", settings.format)]),
});
