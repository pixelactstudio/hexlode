import type { ItemMeta } from "../../engine/types.ts";
import { asImage, codecsOf, pixelsOf, withPixels } from "../../images/image-item.ts";
import { crop } from "../../images/pixel-ops.ts";
import { resizeEntry, type ResizeSettings } from "@hexlode/format";
import { NO_COST, pixelCost, RESIZE_MS_PER_MEGAPIXEL } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export interface ResizePlan {
  /** Size to scale to. */
  width: number;
  height: number;
  /** Area to keep after scaling, for fill. */
  crop?: { x: number; y: number; width: number; height: number };
}

const round = (value: number) => Math.max(1, Math.round(value));

/** Works in upright (displayed) dimensions. Callers swap for quarter-turn orientations. */
export function planResize(settings: ResizeSettings, width: number, height: number): ResizePlan {
  const limit = (scale: number) => (settings.allowUpscale ? scale : Math.min(scale, 1));
  const scaled = (scale: number) => ({ width: round(width * scale), height: round(height * scale) });
  switch (settings.mode) {
    case "longestEdge":
      return scaled(limit(settings.longestEdge / Math.max(width, height)));
    case "width":
      return scaled(limit(settings.width / width));
    case "height":
      return scaled(limit(settings.height / height));
    case "percent":
      return scaled(limit(settings.percent / 100));
    case "box": {
      if (settings.fit === "exact") {
        return {
          width: settings.allowUpscale ? settings.width : Math.min(settings.width, width),
          height: settings.allowUpscale ? settings.height : Math.min(settings.height, height),
        };
      }
      if (settings.fit === "fit") {
        return scaled(limit(Math.min(settings.width / width, settings.height / height)));
      }
      const scale = limit(Math.max(settings.width / width, settings.height / height));
      const size = scaled(scale);
      const cropWidth = Math.min(size.width, settings.width);
      const cropHeight = Math.min(size.height, settings.height);
      return {
        ...size,
        crop: {
          x: Math.floor((size.width - cropWidth) / 2),
          y: Math.floor((size.height - cropHeight) / 2),
          width: cropWidth,
          height: cropHeight,
        },
      };
    }
  }
}

/** The plan in stored pixel dimensions, for an image with the given orientation tag. */
export function planStoredResize(settings: ResizeSettings, meta: ItemMeta): ResizePlan {
  const turned = (meta.orientation ?? 1) >= 5;
  const width = meta.width ?? 1;
  const height = meta.height ?? 1;
  if (!turned) return planResize(settings, width, height);
  const plan = planResize(settings, height, width);
  return {
    width: plan.height,
    height: plan.width,
    crop: plan.crop && {
      x: plan.crop.y,
      y: plan.crop.x,
      width: plan.crop.height,
      height: plan.crop.width,
    },
  };
}

function finalSize(plan: ResizePlan) {
  return plan.crop ? { width: plan.crop.width, height: plan.crop.height } : plan;
}

/** Whether the image already has the planned size, so it passes through as it is. */
function isUnchanged(plan: ResizePlan, meta: ItemMeta) {
  return plan.width === meta.width && plan.height === meta.height && !plan.crop;
}

export const resizeNode = defineNode(resizeEntry, {
  simulate: (settings, meta) => {
    const plan = planStoredResize(settings, meta);
    if (isUnchanged(plan, meta)) return [{ port: "out", meta }];
    return [{ port: "out", meta: { ...meta, ...finalSize(plan), size: undefined } }];
  },
  cost: (settings, meta) =>
    isUnchanged(planStoredResize(settings, meta), meta) ? NO_COST : pixelCost(meta, RESIZE_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Resize runs per item.");
    const item = asImage(input.item);
    const plan = planStoredResize(settings, item.meta);
    if (isUnchanged(plan, item.meta)) return [{ port: "out", item }];
    const codecs = codecsOf(context);
    let pixels = await pixelsOf(item, codecs);
    if (plan.width !== pixels.width || plan.height !== pixels.height) {
      pixels = await codecs.resize(pixels, plan.width, plan.height, settings.method);
    }
    if (plan.crop) {
      pixels = crop(pixels, plan.crop.x, plan.crop.y, plan.crop.width, plan.crop.height);
    }
    return [{ port: "out", item: withPixels(item, pixels) }];
  },
});
