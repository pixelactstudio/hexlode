import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { setExifOrientation } from "../../images/metadata/exif.ts";
import { applyOrientation, flip, rotate } from "../../images/pixel-ops.ts";
import { rotateEntry, type RotateSettings } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

function isQuarterTurn(settings: RotateSettings, orientation: number) {
  const turnedByTag = settings.auto && orientation >= 5;
  return turnedByTag !== (settings.rotate === 90 || settings.rotate === 270);
}

export const rotateNode = defineNode(rotateEntry, {
  simulate: (settings, meta) => {
    const swap = isQuarterTurn(settings, meta.orientation ?? 1);
    return [
      {
        port: "out",
        meta: {
          ...meta,
          width: swap ? meta.height : meta.width,
          height: swap ? meta.width : meta.height,
          orientation: settings.auto ? 1 : meta.orientation,
          size: undefined,
        },
      },
    ];
  },
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Rotate / Flip runs per item.");
    const item = asImage(input.item);
    const orientation = item.meta.orientation ?? 1;
    const applyTag = settings.auto && orientation !== 1;
    const nothingToDo = !applyTag && settings.rotate === 0 && !settings.flipHorizontal && !settings.flipVertical;
    if (nothingToDo) return [{ port: "out", item }];
    let pixels = await pixelsOf(item, codecsOf(context));
    if (applyTag) pixels = applyOrientation(pixels, orientation);
    pixels = rotate(pixels, settings.rotate);
    if (settings.flipHorizontal) pixels = flip(pixels, "horizontal");
    if (settings.flipVertical) pixels = flip(pixels, "vertical");
    const result = withPixels(item, pixels, applyTag ? { orientation: 1 } : {});
    const { exif } = result.payload.metadata;
    if (applyTag && exif) {
      result.payload.metadata = { ...result.payload.metadata, exif: setExifOrientation(exif, 1) };
    }
    return [{ port: "out", item: result }];
  },
});
