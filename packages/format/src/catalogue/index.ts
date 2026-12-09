import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types.ts";
import { adjustEntry } from "./adjust.ts";
import { autoTrimEntry } from "./auto-trim.ts";
import { backgroundEntry } from "./background.ts";
import { bestFormatEntry } from "./best-format.ts";
import { borderEntry } from "./border.ts";
import { compressToSizeEntry } from "./compress-to-size.ts";
import { OUTPUT_PORT } from "./constants.ts";
import { contactSheetEntry } from "./contact-sheet.ts";
import { convertEntry } from "./convert.ts";
import { cropEntry } from "./crop.ts";
import { deduplicateEntry } from "./deduplicate.ts";
import { defineEntry } from "./define.ts";
import { faviconEntry } from "./favicon.ts";
import { filesEntry } from "./files.ts";
import { filterEntry } from "./filter.ts";
import { filtersEntry } from "./filters.ts";
import { imageWatermarkEntry } from "./image-watermark.ts";
import { imagesToPdfEntry } from "./images-to-pdf.ts";
import { optimizePngEntry } from "./optimize-png.ts";
import { outputEntry } from "./output.ts";
import { padEntry } from "./pad.ts";
import { paletteEntry } from "./palette.ts";
import { compareEntry, inspectEntry } from "./passthrough.ts";
import { pixelArtEntry } from "./pixel-art.ts";
import { placeholderEntry } from "./placeholder.ts";
import { renameEntry } from "./rename.ts";
import { resizeEntry } from "./resize.ts";
import { responsiveSetEntry } from "./responsive-set.ts";
import { rotateEntry } from "./rotate.ts";
import { setCopyrightEntry } from "./set-copyright.ts";
import { sharpenBlurEntry } from "./sharpen-blur.ts";
import { splitEntry } from "./split.ts";
import { stripMetadataEntry } from "./strip-metadata.ts";
import { textWatermarkEntry } from "./text-watermark.ts";
import { CUSTOM_NODE_TYPE } from "../constants.ts";
import type { AnyNodeCatalogueEntry, NodeCatalogue } from "../types.ts";

/** Every built-in node type, in catalogue order: node batches one, two and three. */
export const BUILT_IN_NODES = [
  filesEntry,
  filterEntry,
  inspectEntry,
  resizeEntry,
  cropEntry,
  rotateEntry,
  stripMetadataEntry,
  convertEntry,
  compressToSizeEntry,
  optimizePngEntry,
  renameEntry,
  outputEntry,
  compareEntry,
  deduplicateEntry,
  autoTrimEntry,
  padEntry,
  pixelArtEntry,
  splitEntry,
  adjustEntry,
  filtersEntry,
  sharpenBlurEntry,
  backgroundEntry,
  textWatermarkEntry,
  imageWatermarkEntry,
  borderEntry,
  setCopyrightEntry,
  bestFormatEntry,
  responsiveSetEntry,
  faviconEntry,
  placeholderEntry,
  paletteEntry,
  contactSheetEntry,
  imagesToPdfEntry,
] as unknown as AnyNodeCatalogueEntry[];

export function isCustomNodeType(type: string) {
  return CUSTOM_NODE_TYPE.test(type);
}

/**
 * What a custom node is to the format: one image in, one image out of port `out`. Its settings are
 * its own module's business, so the format checks only that they are an object.
 */
export const customNodeEntry = defineEntry({
  type: "custom",
  label: "Custom node",
  category: "colour",
  description: "A WebAssembly module that turns an image into another image.",
  schema: z.record(z.string(), z.unknown()),
  ports: () => OUTPUT_PORT,
  accepts: () => ALL_IMAGE_TYPES,
  produces: (_settings, input) => input,
}) as unknown as AnyNodeCatalogueEntry;

const byType = new Map(BUILT_IN_NODES.map((entry) => [entry.type, entry]));

/**
 * The catalogue the format checks files against: every built-in node, and custom nodes by their
 * `custom:<sha256>` type. Whether a file lists each custom node it uses is checked with the file.
 */
export const NODE_CATALOGUE: NodeCatalogue = {
  get: (type) => byType.get(type) ?? (isCustomNodeType(type) ? customNodeEntry : undefined),
  list: () => [...BUILT_IN_NODES],
};
