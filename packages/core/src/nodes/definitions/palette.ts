import { paletteEntry } from "@hexlode/format";
import { jsonItem, nameWithEnding, stemOf, textItem } from "../../file-items/file-item.ts";
import { asImage, codecsOf, pixelsOf } from "../../images/image-item.ts";
import { extractPalette, type PaletteColour } from "../../images/palette.ts";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

/** A CSS name from a file name: lowercase letters, digits and dashes. */
function cssName(name: string) {
  return (
    stemOf(name)
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, "") || "image"
  );
}

function css(name: string, colours: PaletteColour[]) {
  const prefix = cssName(name);
  const lines = colours.map((colour, index) => `  --${prefix}-${index + 1}: ${colour.hex};`);
  return `:root {\n${lines.join("\n")}\n}\n`;
}

export const paletteNode = defineNode(paletteEntry, {
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL / 4),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Palette runs per item.");
    const item = asImage(input.item);
    const colours = extractPalette(await pixelsOf(item, codecsOf(context)), settings.count);
    const { name, source } = item.meta;
    const output =
      settings.format === "css"
        ? textItem("text", nameWithEnding(name, ".palette.css"), css(name, colours), source)
        : jsonItem(nameWithEnding(name, ".palette.json"), { image: name, colours }, source);
    return [{ port: "out", item: output }];
  },
});
