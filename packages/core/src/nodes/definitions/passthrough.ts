import type { ImageFormat, ItemMeta } from "../../engine/types.ts";
import { asImage, FORMAT_NAMES } from "../../images/image-item.ts";
import { parseExif } from "../../images/metadata/exif.ts";
import { displaySize } from "../../images/pixel-ops.ts";
import { compareEntry, inspectEntry } from "@hexlode/format";
import { defineNode } from "../define-node.ts";

function formatName(meta: { format: string }) {
  return FORMAT_NAMES[meta.format as ImageFormat] ?? meta.format;
}

const keepMeta = (_settings: Record<string, unknown>, meta: ItemMeta) => [{ port: "out", meta }];

export const inspectNode = defineNode(inspectEntry, {
  simulate: keepMeta,
  async run(input, _settings, context) {
    if (input.mode !== "each") throw new Error("Inspect runs per item.");
    const item = asImage(input.item);
    const { metadata } = item.payload;
    const exif = parseExif(metadata.exif);
    const size = displaySize(item.meta);
    context.record({
      name: item.meta.name,
      fields: {
        format: formatName(item.meta),
        width: size.width,
        height: size.height,
        size: item.meta.size ?? null,
        camera: [exif.make, exif.model].filter(Boolean).join(" ") || null,
        dateTaken: exif.dateTaken,
        location: exif.location || exif.hasGps ? "Yes" : "No",
        copyright: exif.copyright,
        artist: exif.artist,
        orientation: exif.orientation,
        colourProfile: metadata.icc ? "Yes" : "No",
        xmp: metadata.xmp ? "Yes" : "No",
      },
    });
    return [{ port: "out", item }];
  },
});

export const compareNode = defineNode(compareEntry, {
  simulate: keepMeta,
  async run(input, _settings, context) {
    if (input.mode !== "each") throw new Error("Compare runs per item.");
    const { meta } = input.item;
    const saved = meta.size === undefined ? null : Math.round((1 - meta.size / meta.source.size) * 1000) / 10;
    context.record({
      name: meta.name,
      fields: {
        sourceFormat: formatName(meta.source),
        format: formatName(meta),
        sourceSize: meta.source.size,
        size: meta.size ?? null,
        savedPercent: saved,
        sourceWidth: meta.source.width ?? null,
        sourceHeight: meta.source.height ?? null,
        width: meta.width ?? null,
        height: meta.height ?? null,
      },
    });
    return [{ port: "out", item: input.item }];
  },
});
