import type { ItemMeta } from "../../engine/types.ts";
import { asImage, codecsOf, nameWithSuffix, uprightPixelsOf, withUprightPixels } from "../../images/image-item.ts";
import { crop, displaySize } from "../../images/pixel-ops.ts";
import { splitEntry, type SplitSettings } from "@hexlode/format";
import { PIXEL_OP_MS_PER_MEGAPIXEL, pixelCost } from "../../engine/cost.ts";
import { defineNode } from "../define-node.ts";

/** Where each tile starts along one side and how long it is, spreading leftover pixels evenly. */
function spans(length: number, parts: number) {
  const edge = (index: number) => Math.round((index * length) / parts);
  return Array.from({ length: parts }, (_, index) => ({ start: edge(index), size: edge(index + 1) - edge(index) }));
}

/** Tiles of an upright image, left to right and top to bottom, with their numbered names. */
function planTiles(settings: SplitSettings, meta: ItemMeta) {
  const { width, height } = displaySize(meta);
  const columns = Math.min(settings.columns, width);
  const rows = Math.min(settings.rows, height);
  const columnSpans = spans(width, columns);
  const rowSpans = spans(height, rows);
  const digits = String(columns * rows).length;
  return rowSpans.flatMap((row, rowIndex) =>
    columnSpans.map((column, columnIndex) => {
      const tileNumber = rowIndex * columns + columnIndex + 1;
      return {
        name: nameWithSuffix(meta.name, `-${String(tileNumber).padStart(digits, "0")}`),
        x: column.start,
        y: row.start,
        width: column.size,
        height: row.size,
      };
    }),
  );
}

export const splitNode = defineNode(splitEntry, {
  simulate: (settings, meta) =>
    planTiles(settings, meta).map((tile) => ({
      port: "out",
      meta: {
        ...meta,
        name: tile.name,
        width: tile.width,
        height: tile.height,
        orientation: 1,
        size: undefined,
      },
    })),
  cost: (_settings, meta) => pixelCost(meta, PIXEL_OP_MS_PER_MEGAPIXEL),
  async run(input, settings, context) {
    if (input.mode !== "each") throw new Error("Split / Tile runs per item.");
    const item = asImage(input.item);
    const tiles = planTiles(settings, item.meta);
    if (tiles.length === 1) return [{ port: "out", item }];
    const upright = await uprightPixelsOf(item, codecsOf(context));
    return tiles.map((tile) => {
      const pixels = crop(upright, tile.x, tile.y, tile.width, tile.height);
      const result = withUprightPixels(item, pixels);
      return { port: "out", item: { ...result, meta: { ...result.meta, name: tile.name } } };
    });
  },
});
