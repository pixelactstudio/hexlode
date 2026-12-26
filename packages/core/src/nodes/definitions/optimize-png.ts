import { asImage, codecsOf, dropWarning, encodeImage } from "../../images/image-item.ts";
import { writeMetadata } from "../../images/metadata/containers.ts";
import { isEmptyMetadata } from "../../images/metadata/strip.ts";
import { optimizePngEntry } from "@hexlode/format";
import { encodeCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const optimizePngNode = defineNode(optimizePngEntry, {
  version: 2,
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta) => encodeCost(meta, "png"),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Optimize PNG runs per item.");
    const item = asImage(input.item);
    const codecs = codecsOf(context);
    const options = { optimisationLevel: settings.level, interlace: settings.interlace };
    if (!item.payload.encoded) {
      // Changed pixels: encode them at this level, with the item's metadata.
      const made = await encodeImage(item, { format: "png", options }, codecs, context.warn);
      // PNG is lossless, so pixels that were not turned upright still match the file.
      const pixels = (item.meta.orientation ?? 1) === 1 ? item.payload.pixels : undefined;
      return [
        { port: "out", item: { meta: { ...made.meta, name: item.meta.name }, payload: { ...made.payload, pixels } } },
      ];
    }
    let bytes = await codecs.optimisePng(item.payload.encoded, options);
    const { metadata } = item.payload;
    if (!isEmptyMetadata(metadata)) {
      const written = await writeMetadata("png", bytes, metadata);
      if (written.dropped.length > 0) context.warn(dropWarning("png", written.dropped));
      bytes = written.bytes;
    }
    if (!item.payload.metadataChanged && bytes.length >= item.payload.encoded.length) {
      return [{ port: "out", item }];
    }
    return [
      {
        port: "out",
        item: {
          meta: { ...item.meta, size: bytes.byteLength },
          payload: {
            encoded: bytes,
            pixels: item.payload.pixels,
            metadata,
            metadataChanged: false,
            encode: { format: "png", options },
          },
        },
      },
    ];
  },
});
