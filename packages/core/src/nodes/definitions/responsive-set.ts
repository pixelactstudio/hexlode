import { responsiveSetEntry, type ResponsiveSettings } from "@hexlode/format";
import { createNameResolver } from "../../engine/delivery-names.ts";
import type { ImageFormat } from "../../engine/types.ts";
import { escapeAttribute, nameWithEnding, textItem, urlOfName, urlOfPath } from "../../file-items/file-item.ts";
import {
  asImage,
  codecsOf,
  encodeImage,
  encodeWithQuality,
  keptFormat,
  keptFormatWarning,
  nameWithSuffix,
  uprightPixelsOf,
  withUprightPixels,
} from "../../images/image-item.ts";
import { displaySize } from "../../images/pixel-ops.ts";
import type { Pixels } from "../../images/types.ts";
import { encodeCost, RESIZE_MS_PER_MEGAPIXEL } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

/** Requested widths up to the image's own; when any were larger, the image's own width too. */
function planWidths(settings: ResponsiveSettings, width: number) {
  const fitting = [...new Set(settings.widths)].filter((value) => value < width);
  const larger = settings.widths.some((value) => value >= width);
  return (larger || fitting.length === 0 ? [...fitting, width] : fitting).toSorted((a, b) => a - b);
}

/** The file's name in the delivery, without folders: a fresh resolver only replaces what file systems refuse. */
const deliveredLeaf = (name: string) => {
  const path = createNameResolver()(name);
  return path.slice(path.lastIndexOf("/") + 1);
};

function snippet(files: { name: string; width: number; height: number }[], settings: ResponsiveSettings) {
  const url = (name: string) => escapeAttribute(`${urlOfPath(settings.path)}${urlOfName(deliveredLeaf(name))}`);
  const largest = files.at(-1);
  if (!largest) throw new Error("A responsive set needs at least one width.");
  return [
    "<img",
    `  src="${url(largest.name)}"`,
    `  srcset="${files.map((file) => `${url(file.name)} ${file.width}w`).join(", ")}"`,
    `  sizes="${escapeAttribute(settings.sizes)}"`,
    `  width="${largest.width}"`,
    `  height="${largest.height}"`,
    '  alt=""',
    '  loading="lazy"',
    '  decoding="async"',
    ">",
    "",
  ].join("\n");
}

export const responsiveSetNode = defineNode(responsiveSetEntry, {
  version: 4,
  cost: (settings, meta) => {
    const format = settings.format === "original" ? keptFormat(meta.format as ImageFormat) : settings.format;
    const count = planWidths(settings, displaySize(meta).width).length;
    const encode = encodeCost(meta, format);
    return {
      ms: (encode.ms + (RESIZE_MS_PER_MEGAPIXEL * ((meta.width ?? 0) * (meta.height ?? 0))) / 1e6) * count,
      encodes: count,
      needsPixels: true,
    };
  },
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Responsive set runs per item.");
    const item = asImage(input.item);
    const codecs = codecsOf(context);
    const pixels = await uprightPixelsOf(item, codecs);
    const own = item.meta.format as ImageFormat;
    const format = settings.format === "original" ? keptFormat(own, pixels) : settings.format;
    if (settings.format === "original" && format !== own) context.warn(keptFormatWarning(format));
    // Largest first: each width is resized from the smallest one already made that is at least
    // twice as wide, which keeps the detail of resizing from full size at a fraction of the work.
    const made: Pixels[] = [];
    const outputs = [];
    for (const width of planWidths(settings, pixels.width).toReversed()) {
      const height = Math.max(1, Math.round((pixels.height * width) / pixels.width));
      const from = made.filter((larger) => larger.width >= width * 2).at(-1) ?? pixels;
      const resized = width === pixels.width ? pixels : await codecs.resize(from, width, height, "lanczos3");
      if (resized !== pixels) made.push(resized);
      const sized = withUprightPixels(item, resized);
      sized.meta = { ...sized.meta, name: nameWithSuffix(item.meta.name, `-${width}w`) };
      outputs.unshift(await encodeImage(sized, encodeWithQuality(format, settings.quality), codecs, context.warn));
    }
    const files = outputs.map((output) => ({
      name: output.meta.name,
      width: output.meta.width ?? 0,
      height: output.meta.height ?? 0,
    }));
    const html = textItem("text", nameWithEnding(item.meta.name, ".html"), snippet(files, settings), item.meta.source);
    return [...outputs.map((output) => ({ port: "out", item: output })), { port: "out", item: html }];
  },
});
