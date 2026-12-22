import { bestFormatEntry, uniqueFormats } from "@hexlode/format";
import type { ImageFormat, NodeWarning } from "../../engine/types.ts";
import {
  asImage,
  codecsOf,
  encodeImage,
  encodeWithQuality,
  FORMAT_NAMES,
  pixelsOf,
  replaceExtension,
} from "../../images/image-item.ts";
import { formatsThatFit } from "../../images/encode-limits.ts";
import type { ImageItem } from "../../images/types.ts";
import { encodeCost, predictedSize } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const bestFormatNode = defineNode(bestFormatEntry, {
  simulate: (settings, meta) => {
    const sizes = uniqueFormats(settings).map((format) => ({
      format,
      size: predictedSize(meta, format),
    }));
    const smallest = sizes.reduce((best, entry) => (entry.size < best.size ? entry : best));
    if (settings.keepOriginal && meta.size !== undefined && meta.size <= smallest.size) {
      return [{ port: "out", meta }];
    }
    return [
      {
        port: "out",
        meta: {
          ...meta,
          format: smallest.format,
          name: replaceExtension(meta.name, smallest.format),
          size: smallest.size,
        },
      },
    ];
  },
  cost: (settings, meta) => {
    const costs = uniqueFormats(settings).map((format) => encodeCost(meta, format));
    return {
      ms: costs.reduce((total, cost) => total + cost.ms, 0),
      encodes: costs.length,
      needsPixels: true,
    };
  },
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Best format runs per item.");
    const item = asImage(input.item);
    const codecs = codecsOf(context);
    const sizes: Record<string, number> = {};
    let best: { item: ImageItem; warnings: NodeWarning[] } | undefined;
    const original =
      settings.keepOriginal && item.payload.encoded && !item.payload.metadataChanged
        ? item.payload.encoded.byteLength
        : undefined;
    if (original !== undefined) sizes.original = original;
    const { width, height } = await pixelsOf(item, codecs);
    for (const format of formatsThatFit(uniqueFormats(settings), width * height)) {
      const warnings: NodeWarning[] = [];
      const encoded = await encodeImage(item, encodeWithQuality(format, settings.quality), codecs, (warning) =>
        warnings.push(warning),
      );
      const size = encoded.meta.size ?? Number.POSITIVE_INFINITY;
      sizes[format] = size;
      if (!best || size < (best.item.meta.size ?? Number.POSITIVE_INFINITY)) {
        best = { item: encoded, warnings };
      }
    }
    const keepsOriginal = original !== undefined && (!best || original <= (best.item.meta.size ?? 0));
    const chosen = keepsOriginal || !best ? item : best.item;
    if (!keepsOriginal) for (const warning of best?.warnings ?? []) context.warn(warning);
    context.record({
      name: item.meta.name,
      fields: { format: FORMAT_NAMES[chosen.meta.format as ImageFormat], ...sizes },
    });
    return [{ port: "out", item: chosen }];
  },
});
