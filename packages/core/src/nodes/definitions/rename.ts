import type { ImageFormat, ItemMeta } from "../../engine/types.ts";
import { IMAGE_EXTENSIONS } from "../../image-input/validators.ts";
import { displaySize } from "../../images/pixel-ops.ts";
import { renameEntry, type RenameSettings } from "@hexlode/format";
import { defineNode } from "../define-node.ts";

/** Renders the new name. An image's extension follows its format; other items keep theirs. */
export function renderName(meta: ItemMeta, settings: RenameSettings) {
  const slash = meta.name.lastIndexOf("/");
  const folder = slash >= 0 ? meta.name.slice(0, slash + 1) : "";
  const leaf = meta.name.slice(slash + 1);
  const dot = leaf.lastIndexOf(".");
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  const kept = dot > 0 ? leaf.slice(dot + 1) : meta.format;
  const size = displaySize(meta);
  let rendered = settings.template
    .replaceAll("{name}", stem)
    .replaceAll("{width}", String(size.width))
    .replaceAll("{height}", String(size.height))
    .replaceAll("{format}", meta.format)
    .replaceAll(/[/\\?%*:|"<>]/g, "-")
    .trim();
  if (settings.replaceSpaces) rendered = rendered.replaceAll(/\s+/g, "-");
  if (settings.lowercase) rendered = rendered.toLocaleLowerCase();
  const extension = meta.kind === "image" ? (IMAGE_EXTENSIONS[meta.format as ImageFormat] ?? meta.format) : kept;
  return `${folder}${rendered || stem}.${extension}`;
}

export const renameNode = defineNode(renameEntry, {
  simulate: (settings, meta) => [{ port: "out", meta: { ...meta, name: renderName(meta, settings) } }],
  async run(input, settings) {
    if (input.mode !== "each") throw new Error("Rename runs per item.");
    const { item } = input;
    return [
      {
        port: "out",
        item: {
          meta: { ...item.meta, name: renderName(item.meta, settings) },
          payload: item.payload,
        },
      },
    ];
  },
});
