import { outputEntry } from "@hexlode/format";
import type { ImageFormat } from "../../engine/types.ts";
import { fileBytes, isFileItem } from "../../file-items/file-item.ts";
import { asImage, codecsOf, fileOf, keptFormat } from "../../images/image-item.ts";
import { encodeCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

export const outputNode = defineNode(outputEntry, {
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta, state) =>
    state.encoded || meta.kind !== "image"
      ? { ms: 0, encodes: 0, needsPixels: false }
      : encodeCost(meta, keptFormat(meta.format as ImageFormat)),
  async run(input, _settings, context) {
    if (input.mode !== "each") throw new Error("Output runs per item.");
    const sink = context.services.output;
    if (!sink) throw new Error("Output storage is not available.");
    if (isFileItem(input.item)) {
      await sink.write(context.nodeId, input.item.meta.name, fileBytes(input.item));
      return [{ port: "out", item: input.item }];
    }
    // The same item, in the encoded form Output saved.
    const file = await fileOf(asImage(input.item), codecsOf(context), context.warn);
    await sink.write(context.nodeId, file.meta.name, file.payload.encoded as Uint8Array);
    return [{ port: "out", item: file }];
  },
});
