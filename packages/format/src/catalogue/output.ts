import { z } from "zod";

import { OUTPUT_PORT } from "#/catalogue/constants";
import { defineEntry } from "#/catalogue/define";
import { ALL_ITEM_TYPES, keptTypes, union } from "#/item-types";

export const outputEntry = defineEntry({
  type: "output",
  label: "Output",
  category: "output",
  description: "Saves items, passes them on, and delivers a ZIP or folder.",
  cacheable: false,
  delivers: true,
  privateSettings: ["archiveName"],
  schema: z.object({
    destination: z.enum(["zip", "folder"]).default("zip"),
    autoDownload: z.boolean().default(false),
    archiveName: z.string().max(120).default("hexlode"),
  }),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_ITEM_TYPES,
  // A HEIC image whose pixels changed is saved, and passed on, as JPEG or PNG.
  produces: (_settings, input) => union([input, keptTypes(input)]),
});
