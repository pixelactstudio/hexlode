import type { ImageFormat } from "../../engine/types.ts";
import { asImage, dropWarning, withMetadata } from "../../images/image-item.ts";
import { writeMetadata } from "../../images/metadata/containers.ts";
import { setExifText } from "../../images/metadata/exif.ts";
import { setCopyrightEntry } from "@hexlode/format";
import { defineNode } from "../define-node.ts";

export const setCopyrightNode = defineNode(setCopyrightEntry, {
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: () => ({ ms: 2, encodes: 0, needsPixels: false }),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Set copyright / author runs per item.");
    const item = asImage(input.item);
    const artist = settings.artist.trim() || undefined;
    const copyright = settings.copyright.trim() || undefined;
    if (!artist && !copyright) return [{ port: "out", item }];
    const metadata = {
      ...item.payload.metadata,
      exif: setExifText(item.payload.metadata.exif, { artist, copyright }),
    };
    const changed = withMetadata(item, metadata);
    const { encoded } = item.payload;
    if (!encoded) return [{ port: "out", item: changed }];
    // Rewrite the container now, without re-encoding, like Strip metadata.
    const format = item.meta.format as ImageFormat;
    const written = await writeMetadata(format, encoded, metadata);
    if (written.dropped.length > 0) context.warn(dropWarning(format, written.dropped));
    return [
      {
        port: "out",
        item: {
          meta: { ...changed.meta, size: written.bytes.byteLength },
          payload: { ...changed.payload, encoded: written.bytes, metadataChanged: false },
        },
      },
    ];
  },
});
