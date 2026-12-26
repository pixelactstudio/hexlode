import { exactHash, isNearDuplicate, type NearFingerprint, nearFingerprint } from "../../images/fingerprint.ts";
import { asImage, codecsOf, uprightPixelsOf } from "../../images/image-item.ts";
import { deduplicateEntry, DUPLICATES_PORT } from "@hexlode/format";
import type { FailedInput } from "../../engine/types.ts";
import type { Pixels } from "../../images/types.ts";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

interface Group {
  fingerprint: string | NearFingerprint;
  kept: number;
  pixels: number;
  name: string;
}

export const deduplicateNode = defineNode(deduplicateEntry, {
  version: 2,
  // For estimates: every item counts as unique and leaves by Unique, unchanged.
  simulate: (_settings, meta) => [{ port: "out", meta }],
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "all") throw new Error("Deduplicate waits for every item.");
    const codecs = codecsOf(context);
    const groups: Group[] = [];
    /** Each item in order, with the group it joined. */
    const members: { group: Group; name: string; index: number }[] = [];
    const failed: FailedInput[] = [];
    let next = 0;
    for await (const entry of input.items) {
      const index = next;
      next += 1;
      const item = asImage(entry);
      let pixels: Pixels;
      try {
        // As shown, so a photo and its copy saved upright match.
        pixels = await uprightPixelsOf(item, codecs);
      } catch (reason) {
        failed.push({ failed: index, reason });
        continue;
      }
      const fingerprint = settings.mode === "exact" ? exactHash(pixels) : await nearFingerprint(pixels, codecs);
      const area = pixels.width * pixels.height;
      const limit = settings.difference / 100;
      const match = groups.find((group) =>
        typeof fingerprint === "string"
          ? group.fingerprint === fingerprint
          : isNearDuplicate(group.fingerprint as NearFingerprint, fingerprint, limit),
      );
      if (match) {
        members.push({ group: match, name: item.meta.name, index });
        if (settings.keep === "largest" && area > match.pixels) {
          match.kept = index;
          match.pixels = area;
          match.name = item.meta.name;
        }
      } else {
        const group: Group = { fingerprint, kept: index, pixels: area, name: item.meta.name };
        groups.push(group);
        members.push({ group, name: item.meta.name, index });
      }
    }
    const passed = members.map(({ group, name, index }) => {
      const kept = group.kept === index;
      if (!kept) {
        context.record({ name, fields: { duplicateOf: group.name } });
      }
      return { port: kept ? "out" : DUPLICATES_PORT, input: index };
    });
    return [...passed, ...failed];
  },
});
