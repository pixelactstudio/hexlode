import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { adjustTone, isNeutral } from "../../images/tone.ts";
import { adjustEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const adjustNode = defineNode(adjustEntry, {
  simulate: (settings, meta) => [{ port: "out", meta: isNeutral(settings) ? meta : { ...meta, size: undefined } }],
  cost: (settings, meta) =>
    isNeutral(settings) ? { ms: 0, encodes: 0, needsPixels: false } : pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Adjust runs per item.");
    const item = asImage(input.item);
    if (isNeutral(settings)) return [{ port: "out", item }];
    const pixels = await pixelsOf(item, codecsOf(context));
    return [{ port: "out", item: withPixels(item, adjustTone(pixels, settings)) }];
  },
});
