import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { scalePixelArt } from "../../images/shape.ts";
import { MAX_RESIZE_DIMENSION, pixelArtEntry } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const pixelArtNode = defineNode(pixelArtEntry, {
  simulate: (settings, meta) => [
    {
      port: "out",
      meta: {
        ...meta,
        width: (meta.width ?? 0) * settings.scale,
        height: (meta.height ?? 0) * settings.scale,
        size: undefined,
      },
    },
  ],
  cost: (settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL * settings.scale ** 2),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Pixel-art upscale runs per item.");
    const item = asImage(input.item);
    const longest = Math.max(item.meta.width ?? 0, item.meta.height ?? 0) * settings.scale;
    if (longest > MAX_RESIZE_DIMENSION) {
      throw new Error(
        `Enlarged ${settings.scale}x, this image would be ${longest.toLocaleString("en")} pixels long. The limit is ${MAX_RESIZE_DIMENSION.toLocaleString("en")}.`,
      );
    }
    const pixels = await pixelsOf(item, codecsOf(context));
    const scaled = scalePixelArt(pixels, settings.scale, settings.method);
    return [{ port: "out", item: withPixels(item, scaled) }];
  },
});
