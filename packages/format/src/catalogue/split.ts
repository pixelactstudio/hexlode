import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { OUTPUT_PORT } from "./constants.ts";
import { defineEntry } from "./define.ts";

const count = z.number().int().min(1).max(20);

const schema = z.object({ columns: count.default(3), rows: count.default(1) });

export type SplitSettings = z.infer<typeof schema>;

export const splitEntry = defineEntry({
  type: "split",
  label: "Split / Tile",
  category: "size",
  description: "Cuts one image into a grid of images.",
  schema,
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
