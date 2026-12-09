import { rgbaOf } from "../../images/colour";
import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item";
import { applyFilter } from "../../images/tone";
import { filtersEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost";
import { defineNode } from "../define-node";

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
