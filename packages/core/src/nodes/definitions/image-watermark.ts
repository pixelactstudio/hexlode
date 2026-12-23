import { inspectImageHeader } from "../../image-input/validators.ts";
import { drawOver } from "../../images/compose.ts";
import { asImage, codecsOf, uprightMeta, uprightPixelsOf, withUprightPixels } from "../../images/image-item.ts";
import type { Codecs, Pixels } from "../../images/types.ts";
import { base64ToBytes, imageWatermarkEntry, type Logo } from "@hexlode/format";
import { NO_COST, PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";
import { placeAt } from "./crop.ts";

/** The last logo this worker decoded, so a batch decodes it once. */
let decoded: { data: string; pixels: Promise<Pixels> } | undefined;

function logoPixels(logo: Logo, codecs: Codecs) {
  if (decoded?.data !== logo.data) {
    const bytes = base64ToBytes(logo.data);
    const { format } = inspectImageHeader(bytes.slice().buffer);
    decoded = { data: logo.data, pixels: codecs.decode(format, bytes) };
  }
  return decoded.pixels;
}

export const imageWatermarkNode = defineNode(imageWatermarkEntry, {
  simulate: (settings, meta) => [{ port: "out", meta: settings.logo ? uprightMeta(meta) : meta }],
  cost: (settings, meta) => (settings.logo ? pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL) : NO_COST),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Image watermark runs per item.");
    const item = asImage(input.item);
    if (!settings.logo) {
      context.warn({
        code: "no_logo",
        message: "No logo is chosen, so images pass through unchanged.",
      });
      return [{ port: "out", item }];
    }
    if (settings.opacity === 0) return [{ port: "out", item }];
    const codecs = codecsOf(context);
    // Positions follow the image as it is shown, so turned photos are made upright first.
    const pixels = await uprightPixelsOf(item, codecs);
    const logo = await logoPixels(settings.logo, codecs);
    const width = Math.max(1, Math.round((settings.scale / 100) * pixels.width));
    const height = Math.max(1, Math.round((width * logo.height) / logo.width));
    const scaled =
      width === logo.width && height === logo.height ? logo : await codecs.resize(logo, width, height, "lanczos3");
    const margin = Math.round((settings.margin / 100) * Math.min(pixels.width, pixels.height));
    const spot = placeAt(
      settings.position,
      Math.max(0, pixels.width - width - margin * 2),
      Math.max(0, pixels.height - height - margin * 2),
    );
    const base: Pixels = { ...pixels, data: new Uint8ClampedArray(pixels.data) };
    drawOver(base, scaled, spot.x + margin, spot.y + margin, settings.opacity / 100);
    return [{ port: "out", item: withUprightPixels(item, base) }];
  },
});
