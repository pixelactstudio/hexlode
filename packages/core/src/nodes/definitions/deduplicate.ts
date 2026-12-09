import { differenceHash, exactHash, hashDistance } from "../../images/fingerprint.ts";
import { asImage, codecsOf, pixelsOf } from "../../images/image-item.ts";
import { deduplicateEntry, DUPLICATES_PORT } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

interface Group {
  fingerprint: string | Uint32Array;
  kept: number;
  pixels: number;
  name: string;
}

export const deduplicateNode = defineNode(deduplicateEntry, {
  // For estimates: every item counts as unique and leaves by Unique, unchanged.
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "all") throw new Error("Deduplicate waits for every item.");
    const codecs = codecsOf(context);
    const groups: Group[] = [];
    /** Each item in order, with the group it joined. */
    const members: { group: Group; name: string }[] = [];
    let index = 0;
    for await (const entry of input.items) {
      const item = asImage(entry);
      const pixels = await pixelsOf(item, codecs);
      const fingerprint = settings.mode === "exact" ? exactHash(pixels) : await differenceHash(pixels, codecs);
      const area = pixels.width * pixels.height;
      const limit = settings.difference / 100;
      const match = groups.find((group) =>
        typeof fingerprint === "string"
          ? group.fingerprint === fingerprint
          : hashDistance(group.fingerprint as Uint32Array, fingerprint) <= limit,
      );
      if (match) {
        members.push({ group: match, name: item.meta.name });
        if (settings.keep === "largest" && area > match.pixels) {
          match.kept = index;
          match.pixels = area;
          match.name = item.meta.name;
        }
      } else {
        const group: Group = { fingerprint, kept: index, pixels: area, name: item.meta.name };
        groups.push(group);
        members.push({ group, name: item.meta.name });
      }
      index += 1;
    }
    return members.map(({ group, name }, position) => {
      const kept = group.kept === position;
      if (!kept) {
        context.record({ name, fields: { duplicateOf: group.name } });
      }
      return { port: kept ? "out" : DUPLICATES_PORT, input: position };
    });
  },
});
