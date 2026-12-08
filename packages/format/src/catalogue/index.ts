import { z } from "zod";

import { ALL_IMAGE_TYPES } from "#/item-types";
import { adjustEntry } from "#/catalogue/adjust";
import { autoTrimEntry } from "#/catalogue/auto-trim";
import { backgroundEntry } from "#/catalogue/background";
import { bestFormatEntry } from "#/catalogue/best-format";
import { borderEntry } from "#/catalogue/border";
import { compressToSizeEntry } from "#/catalogue/compress-to-size";
import { OUTPUT_PORT } from "#/catalogue/constants";
import { contactSheetEntry } from "#/catalogue/contact-sheet";
import { convertEntry } from "#/catalogue/convert";
import { cropEntry } from "#/catalogue/crop";
import { deduplicateEntry } from "#/catalogue/deduplicate";
import { defineEntry } from "#/catalogue/define";
import { faviconEntry } from "#/catalogue/favicon";
import { filesEntry } from "#/catalogue/files";
import { filterEntry } from "#/catalogue/filter";
import { filtersEntry } from "#/catalogue/filters";
import { imageWatermarkEntry } from "#/catalogue/image-watermark";
import { imagesToPdfEntry } from "#/catalogue/images-to-pdf";
import { optimizePngEntry } from "#/catalogue/optimize-png";
import { outputEntry } from "#/catalogue/output";
import { padEntry } from "#/catalogue/pad";
import { paletteEntry } from "#/catalogue/palette";
import { compareEntry, inspectEntry } from "#/catalogue/passthrough";
import { pixelArtEntry } from "#/catalogue/pixel-art";
import { placeholderEntry } from "#/catalogue/placeholder";
import { renameEntry } from "#/catalogue/rename";
import { resizeEntry } from "#/catalogue/resize";
import { responsiveSetEntry } from "#/catalogue/responsive-set";
import { rotateEntry } from "#/catalogue/rotate";
import { setCopyrightEntry } from "#/catalogue/set-copyright";
import { sharpenBlurEntry } from "#/catalogue/sharpen-blur";
import { splitEntry } from "#/catalogue/split";
import { stripMetadataEntry } from "#/catalogue/strip-metadata";
import { textWatermarkEntry } from "#/catalogue/text-watermark";
import { CUSTOM_NODE_TYPE } from "#/constants";
import type { AnyNodeCatalogueEntry, NodeCatalogue } from "#/types";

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
