import { asImage, codecsOf, dropWarning, pixelsOf } from "../../images/image-item.ts";
import { writeMetadata } from "../../images/metadata/containers.ts";
import { isEmptyMetadata } from "../../images/metadata/strip.ts";
import { optimizePngEntry } from "@hexlode/format";
import { encodeCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const optimizePngNode = defineNode(optimizePngEntry, {
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta) => encodeCost(meta, "png"),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Optimize PNG runs per item.");
    const item = asImage(input.item);
    const codecs = codecsOf(context);
    const options = { optimisationLevel: settings.level, interlace: settings.interlace };
    let bytes = item.payload.encoded
      ? await codecs.optimisePng(item.payload.encoded, options)
      : await codecs.encode({ format: "png", options }, await pixelsOf(item, codecs));
    const { metadata } = item.payload;
    if (!isEmptyMetadata(metadata)) {
      const written = await writeMetadata("png", bytes, metadata);
      if (written.dropped.length > 0) context.warn(dropWarning("png", written.dropped));
      bytes = written.bytes;
    }
    if (item.payload.encoded && !item.payload.metadataChanged && bytes.length >= item.payload.encoded.length) {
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
