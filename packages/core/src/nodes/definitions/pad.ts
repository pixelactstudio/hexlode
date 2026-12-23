import { gaussianBlur } from "../../images/blur.ts";
import { rgbaOf } from "../../images/colour.ts";
import { canvas, drawOver } from "../../images/compose.ts";
import { asImage, codecsOf, uprightMeta, uprightPixelsOf, withUprightPixels } from "../../images/image-item.ts";
import { crop, displaySize } from "../../images/pixel-ops.ts";
import type { Codecs, Pixels } from "../../images/types.ts";
import { padEntry, type PadSettings } from "@hexlode/format";
import { NO_COST, PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";
import { placeAt, ratioOf } from "./crop.ts";

/** The blurred fill is built this small, then scaled up, which also softens it. */
const BLUR_FILL_EDGE = 96;
/** Blur strength of the fill, as a share of its longest edge. */
const BLUR_FILL_SIGMA = 0.04;

/** The canvas that gives an upright image the chosen ratio, and where the image sits on it. */
function planPad(settings: PadSettings, width: number, height: number) {
  const ratio = ratioOf(settings);
  const margin = Math.round((settings.margin / 100) * Math.max(width, height));
  const inner = { width: width + margin * 2, height: height + margin * 2 };
  // Narrower than the ratio: add width. Otherwise add height.
  const size =
    inner.width / inner.height < ratio
      ? { width: Math.max(inner.width, Math.round(inner.height * ratio)), height: inner.height }
      : { width: inner.width, height: Math.max(inner.height, Math.round(inner.width / ratio)) };
  const spot = placeAt(settings.position, size.width - inner.width, size.height - inner.height);
  return { ...size, x: spot.x + margin, y: spot.y + margin };
}

/** The image scaled to cover the canvas, blurred. */
async function blurredFill(pixels: Pixels, width: number, height: number, codecs: Codecs) {
  const shrink = Math.min(1, BLUR_FILL_EDGE / Math.max(width, height));
  const small = {
    width: Math.max(1, Math.round(width * shrink)),
    height: Math.max(1, Math.round(height * shrink)),
  };
  const cover = Math.max(small.width / pixels.width, small.height / pixels.height);
  const scaled = await codecs.resize(
    pixels,
    Math.max(small.width, Math.round(pixels.width * cover)),
    Math.max(small.height, Math.round(pixels.height * cover)),
    "triangle",
  );
  const centred = crop(
    scaled,
    Math.floor((scaled.width - small.width) / 2),
    Math.floor((scaled.height - small.height) / 2),
    small.width,
    small.height,
  );
  const blurred = gaussianBlur(centred, Math.max(small.width, small.height) * BLUR_FILL_SIGMA);
  return codecs.resize(blurred, width, height, "triangle");
}

export const padNode = defineNode(padEntry, {
  simulate: (settings, meta) => {
    const upright = displaySize(meta);
    const plan = planPad(settings, upright.width, upright.height);
    if (plan.width === upright.width && plan.height === upright.height) {
      return [{ port: "out", meta }];
    }
    return [{ port: "out", meta: { ...uprightMeta(meta), width: plan.width, height: plan.height } }];
  },
  cost: (settings, meta) => {
    const upright = displaySize(meta);
    const plan = planPad(settings, upright.width, upright.height);
    const unchanged = plan.width === upright.width && plan.height === upright.height;
    return unchanged ? NO_COST : pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL * 2);
  },
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Pad / Extend runs per item.");
    const item = asImage(input.item);
    const upright = displaySize(item.meta);
    const plan = planPad(settings, upright.width, upright.height);
    if (plan.width === upright.width && plan.height === upright.height) {
      return [{ port: "out", item }];
    }
    const codecs = codecsOf(context);
    const pixels = await uprightPixelsOf(item, codecs);
    const base =
      settings.fill === "blur"
        ? await blurredFill(pixels, plan.width, plan.height, codecs)
        : canvas(plan.width, plan.height, rgbaOf(settings.colour));
    return [{ port: "out", item: withUprightPixels(item, drawOver(base, pixels, plan.x, plan.y)) }];
  },
});
