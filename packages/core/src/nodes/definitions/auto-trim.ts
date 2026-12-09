import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { crop } from "../../images/pixel-ops.ts";
import { padArea, trimBounds } from "../../images/shape.ts";
import { autoTrimEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const autoTrimNode = defineNode(autoTrimEntry, {
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Auto-trim runs per item.");
    const item = asImage(input.item);
    const pixels = await pixelsOf(item, codecsOf(context));
    const bounds = trimBounds(pixels, settings.tolerance);
    if (!bounds) return [{ port: "out", item }];
    const area = padArea(bounds, settings.padding, pixels.width, pixels.height);
    if (area.width === pixels.width && area.height === pixels.height) {
      return [{ port: "out", item }];
    }
    const trimmed = crop(pixels, area.x, area.y, area.width, area.height);
    return [{ port: "out", item: withPixels(item, trimmed) }];
  },
});
