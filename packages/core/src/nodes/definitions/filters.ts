import { rgbaOf } from "../../images/colour.ts";
import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { applyFilter } from "../../images/tone.ts";
import { filtersEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const filtersNode = defineNode(filtersEntry, {
  simulate: (settings, meta) => [{ port: "out", meta: settings.strength === 0 ? meta : { ...meta, size: undefined } }],
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Filters runs per item.");
    const item = asImage(input.item);
    if (settings.strength === 0) return [{ port: "out", item }];
    const pixels = await pixelsOf(item, codecsOf(context));
    const result = applyFilter(pixels, {
      filter: settings.filter,
      strength: settings.strength,
      shadows: rgbaOf(settings.shadows),
      highlights: rgbaOf(settings.highlights),
    });
    return [{ port: "out", item: withPixels(item, result) }];
  },
});
