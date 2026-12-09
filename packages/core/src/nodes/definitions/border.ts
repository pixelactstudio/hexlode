import type { ItemMeta } from "../../engine/types.ts";
import { rgbaOf } from "../../images/colour.ts";
import { canvas, drawOver, roundCorners } from "../../images/compose.ts";
import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { borderEntry, type BorderSettings } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

/** Border width and corner radius in pixels for an image of this size. */
function borderPixels(settings: BorderSettings, meta: Pick<ItemMeta, "width" | "height">) {
  const shorter = Math.min(meta.width ?? 0, meta.height ?? 0);
  const toPixels = (value: number) => (settings.unit === "pixels" ? value : (value / 100) * shorter);
  return { border: Math.round(toPixels(settings.border)), radius: toPixels(settings.radius) };
}

export const borderNode = defineNode(borderEntry, {
  simulate: (settings, meta) => {
    const { border } = borderPixels(settings, meta);
    return [
      {
        port: "out",
        meta: {
          ...meta,
          width: (meta.width ?? 0) + border * 2,
          height: (meta.height ?? 0) + border * 2,
          size: undefined,
        },
      },
    ];
  },
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Border / Rounded corners runs per item.");
    const item = asImage(input.item);
    const { border, radius } = borderPixels(settings, item.meta);
    if (border === 0 && radius <= 0) return [{ port: "out", item }];
    let pixels = await pixelsOf(item, codecsOf(context));
    if (border > 0) {
      const framed = canvas(pixels.width + border * 2, pixels.height + border * 2, rgbaOf(settings.borderColour));
      pixels = drawOver(framed, pixels, border, border);
    }
    if (radius > 0) {
      const fill = settings.corners === "colour" ? rgbaOf(settings.cornerColour) : null;
      pixels = roundCorners(pixels, radius, fill);
    }
    return [{ port: "out", item: withPixels(item, pixels) }];
  },
});
