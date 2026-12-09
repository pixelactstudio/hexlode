import { rgbaOf } from "../../images/colour.ts";
import { flatten } from "../../images/compose.ts";
import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { hasTransparency } from "../../images/pixel-ops.ts";
import { backgroundEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const backgroundNode = defineNode(backgroundEntry, {
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta) =>
    meta.format === "jpeg" ? { ms: 0, encodes: 0, needsPixels: false } : pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Background runs per item.");
    const item = asImage(input.item);
    // JPEG has no transparency to replace.
    if (item.meta.format === "jpeg") return [{ port: "out", item }];
    const pixels = await pixelsOf(item, codecsOf(context));
    if (!hasTransparency(pixels)) return [{ port: "out", item }];
    return [{ port: "out", item: withPixels(item, flatten(pixels, rgbaOf(settings.colour))) }];
  },
});
