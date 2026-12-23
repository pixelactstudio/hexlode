import { rgbaOf } from "../../images/colour.ts";
import { drawOver } from "../../images/compose.ts";
import { asImage, codecsOf, uprightMeta, uprightPixelsOf, withUprightPixels } from "../../images/image-item.ts";
import { textOf, type TextRenderer } from "../../images/text.ts";
import type { Pixels } from "../../images/types.ts";
import { textWatermarkEntry, type TextWatermarkSettings } from "@hexlode/format";
import { NO_COST, PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";
import { placeAt } from "./crop.ts";

/** Tiled text repeats with this much space between copies, in font sizes. */
const TILE_GAP = 1.5;

function placeTiles(base: Pixels, mark: Pixels, gap: number, opacity: number) {
  const stepX = mark.width + gap;
  const stepY = mark.height + gap;
  for (let row = 0, y = -mark.height / 2; y < base.height; row += 1, y += stepY) {
    const shift = row % 2 === 0 ? 0 : stepX / 2;
    for (let x = -stepX + shift; x < base.width; x += stepX) {
      drawOver(base, mark, Math.round(x), Math.round(y), opacity);
    }
  }
  return base;
}

function watermark(pixels: Pixels, settings: TextWatermarkSettings, text: TextRenderer) {
  const shorter = Math.min(pixels.width, pixels.height);
  const fontSize = Math.max(1, Math.round((settings.size / 100) * shorter));
  const rgba = rgbaOf(settings.colour);
  const opacity = (settings.opacity / 100) * (rgba[3] / 255);
  const mark = text.render(settings.text.trim(), {
    size: fontSize,
    colour: rgba,
    family: settings.font,
    bold: settings.bold,
    angle: settings.tile ? settings.angle : 0,
  });
  const base: Pixels = { ...pixels, data: new Uint8ClampedArray(pixels.data) };
  if (settings.tile) return placeTiles(base, mark, Math.round(fontSize * TILE_GAP), opacity);
  const margin = Math.round((settings.margin / 100) * shorter);
  const spot = placeAt(
    settings.position,
    Math.max(0, pixels.width - mark.width - margin * 2),
    Math.max(0, pixels.height - mark.height - margin * 2),
  );
  return drawOver(base, mark, spot.x + margin, spot.y + margin, opacity);
}

export const textWatermarkNode = defineNode(textWatermarkEntry, {
  simulate: (settings, meta) => [{ port: "out", meta: settings.text.trim() ? uprightMeta(meta) : meta }],
  cost: (settings, meta) => (settings.text.trim() ? pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL) : NO_COST),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Text watermark runs per item.");
    const item = asImage(input.item);
    if (!settings.text.trim() || settings.opacity === 0) return [{ port: "out", item }];
    // Positions follow the image as it is shown, so turned photos are made upright first.
    const pixels = await uprightPixelsOf(item, codecsOf(context));
    return [{ port: "out", item: withUprightPixels(item, watermark(pixels, settings, textOf(context))) }];
  },
});
