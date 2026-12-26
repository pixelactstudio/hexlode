import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { defineEntry } from "./define.ts";
import type { Port } from "../types.ts";

export const DUPLICATES_PORT = "duplicates";

const PORTS: Port[] = [
  { id: "out", label: "Unique" },
  { id: DUPLICATES_PORT, label: "Duplicates" },
];

export const deduplicateEntry = defineEntry({
  type: "deduplicate",
  label: "Deduplicate",
  category: "input",
  description: "Drops exact duplicates, or near duplicates by image fingerprint.",
  mode: "all",
  schema: z.object({
    /** Exact compares every pixel; near compares fingerprints that survive re-encoding and resizing. */
    mode: z.enum(["exact", "near"]).default("near"),
    /**
     * Near duplicates: the share of fingerprint bits that may differ, in percent. Resaved and
     * resized copies differ by under 5%, different photos of similar scenes by over 12%. Images
     * of clearly other colours or another shape never match, whatever it is set to.
     */
    difference: z.number().min(0).max(30).default(8),
    /** Which image of a group stays: the first to arrive or the one with the most pixels. */
    keep: z.enum(["first", "largest"]).default("first"),
  }),
  ports: () => PORTS,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
});
