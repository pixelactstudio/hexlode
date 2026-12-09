import { ELSE_PORT, filterEntry, type FilterRule } from "@hexlode/format";
import type { ImageFormat, ItemMeta } from "../../engine/types.ts";
import { asImage, codecsOf, pixelsOf } from "../../images/image-item.ts";
import { displaySize, hasTransparency } from "../../images/pixel-ops.ts";
import { defineNode } from "../define-node.ts";

function matchesFromMeta(rule: FilterRule, meta: ItemMeta): boolean | null {
  const size = displaySize(meta);
  const compareTo = (value: number, limit: number) => (rule.operator === "less" ? value < limit : value > limit);
  switch (rule.field) {
    case "format": {
      const listed = rule.formats.includes(meta.format as ImageFormat);
      return rule.operator === "is" ? listed : !listed;
    }
    case "fileSize":
      return meta.size === undefined ? null : compareTo(meta.size / 1024, rule.kilobytes);
    case "width":
      return compareTo(size.width, rule.pixels);
    case "height":
      return compareTo(size.height, rule.pixels);
    case "longestEdge":
      return compareTo(Math.max(size.width, size.height), rule.pixels);
    case "orientation": {
      const shape = size.width === size.height ? "square" : size.width > size.height ? "landscape" : "portrait";
      return shape === rule.orientation;
    }
    case "transparency":
      return null;
  }
}

export const filterNode = defineNode(filterEntry, {
  simulate: (settings, meta) => {
    for (const rule of settings.rules) {
      const matches = matchesFromMeta(rule, meta);
      if (matches === null) return null;
      if (matches) return [{ port: rule.id, meta }];
    }
    return [{ port: ELSE_PORT, meta }];
  },
  cost: (settings) => ({
    ms: 0,
    encodes: 0,
    needsPixels: settings.rules.some((rule) => rule.field === "transparency"),
  }),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Filter runs per item.");
    const item = asImage(input.item);
    for (const rule of settings.rules) {
      let matches = matchesFromMeta(rule, item.meta);
      if (matches === null && rule.field === "transparency") {
        const transparent = hasTransparency(await pixelsOf(item, codecsOf(context)));
        matches = rule.operator === "has" ? transparent : !transparent;
      }
      if (matches) return [{ port: rule.id, item }];
    }
    return [{ port: ELSE_PORT, item }];
  },
});
