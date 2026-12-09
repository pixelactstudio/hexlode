import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { setExifOrientation } from "../../images/metadata/exif.ts";
import { applyOrientation, crop, displaySize } from "../../images/pixel-ops.ts";
import { cropEntry, type CropPosition, type CropSettings } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

/** The width to height ratio of an aspect setting, preset or custom. */
export function ratioOf(settings: Pick<CropSettings, "aspect" | "customWidth" | "customHeight">) {
  if (settings.aspect === "custom") return settings.customWidth / settings.customHeight;
  const [width = Number.NaN, height = Number.NaN] = settings.aspect.split(":").map(Number);
  return width / height;
}

/** The largest area with the chosen aspect ratio, placed at the chosen position. */
export function planCrop(settings: CropSettings, width: number, height: number) {
  const ratio = ratioOf(settings);
  const cropWidth = Math.max(1, Math.min(width, Math.round(height * ratio)));
  const cropHeight = Math.max(1, Math.min(height, Math.round(cropWidth / ratio)));
  const { x, y } = placeAt(settings.position, width - cropWidth, height - cropHeight);
  return { x, y, width: cropWidth, height: cropHeight };
}

/** Where something sits when `spareX` by `spareY` pixels are left over around it. */
export function placeAt(position: CropPosition, spareX: number, spareY: number) {
  const x = position.includes("left") ? 0 : position.includes("right") ? spareX : Math.floor(spareX / 2);
  const y = position.includes("top") ? 0 : position.includes("bottom") ? spareY : Math.floor(spareY / 2);
  return { x, y };
}

export const cropNode = defineNode(cropEntry, {
  simulate: (settings, meta) => {
    const upright = displaySize(meta);
    const area = planCrop(settings, upright.width, upright.height);
    return [
      {
        port: "out",
        meta: { ...meta, width: area.width, height: area.height, orientation: 1, size: undefined },
      },
    ];
  },
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Crop runs per item.");
    const item = asImage(input.item);
    const orientation = item.meta.orientation ?? 1;
    const upright = applyOrientation(await pixelsOf(item, codecsOf(context)), orientation);
    const area = planCrop(settings, upright.width, upright.height);
    const unchanged = orientation === 1 && area.width === upright.width && area.height === upright.height;
    if (unchanged) return [{ port: "out", item }];
    const cropped = withPixels(item, crop(upright, area.x, area.y, area.width, area.height), {
      orientation: 1,
    });
    const { exif } = cropped.payload.metadata;
    if (exif && orientation !== 1) {
      cropped.payload.metadata = { ...cropped.payload.metadata, exif: setExifOrientation(exif, 1) };
    }
    return [{ port: "out", item: cropped }];
  },
});
