import type { ImageFormat } from "../../engine/types.ts";
import { asImage, dropWarning, withMetadata } from "../../images/image-item.ts";
import { cutAttachments, writeMetadata } from "../../images/metadata/containers.ts";
import { parseExif } from "../../images/metadata/exif.ts";
import { stripMetadata } from "../../images/metadata/strip.ts";
import { stripMetadataEntry } from "@hexlode/format";
import { defineNode } from "../define-node.ts";

export const stripMetadataNode = defineNode(stripMetadataEntry, {
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: () => ({ ms: 2, encodes: 0, needsPixels: false }),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Strip metadata runs per item.");
    const item = asImage(input.item);
    const metadata = stripMetadata(item.payload.metadata, settings);
    const orientation = parseExif(metadata.exif).orientation;
    const stripped = withMetadata(item, metadata, { orientation });
    const { encoded } = item.payload;
    if (!encoded) return [{ port: "out", item: stripped }];
    const format = item.meta.format as ImageFormat;
    const written = await writeMetadata(format, cutAttachments(format, encoded), metadata);
    if (written.dropped.length > 0) context.warn(dropWarning(format, written.dropped));
    return [
      {
        port: "out",
        item: {
          meta: { ...stripped.meta, size: written.bytes.byteLength },
          payload: {
            ...stripped.payload,
            encoded: written.bytes,
            pixels: item.payload.pixels,
            metadataChanged: false,
          },
        },
      },
    ];
  },
});
