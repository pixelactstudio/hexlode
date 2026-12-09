import { z } from "zod";

import { ALL_IMAGE_TYPES } from "../item-types";
import { adjustEntry } from "./adjust";
import { autoTrimEntry } from "./auto-trim";
import { backgroundEntry } from "./background";
import { bestFormatEntry } from "./best-format";
import { borderEntry } from "./border";
import { compressToSizeEntry } from "./compress-to-size";
import { OUTPUT_PORT } from "./constants";
import { contactSheetEntry } from "./contact-sheet";
import { convertEntry } from "./convert";
import { cropEntry } from "./crop";
import { deduplicateEntry } from "./deduplicate";
import { defineEntry } from "./define";
import { faviconEntry } from "./favicon";
import { filesEntry } from "./files";
import { filterEntry } from "./filter";
import { filtersEntry } from "./filters";
import { imageWatermarkEntry } from "./image-watermark";
import { imagesToPdfEntry } from "./images-to-pdf";
import { optimizePngEntry } from "./optimize-png";
import { outputEntry } from "./output";
import { padEntry } from "./pad";
import { paletteEntry } from "./palette";
import { compareEntry, inspectEntry } from "./passthrough";
import { pixelArtEntry } from "./pixel-art";
import { placeholderEntry } from "./placeholder";
import { renameEntry } from "./rename";
import { resizeEntry } from "./resize";
import { responsiveSetEntry } from "./responsive-set";
import { rotateEntry } from "./rotate";
import { setCopyrightEntry } from "./set-copyright";
import { sharpenBlurEntry } from "./sharpen-blur";
import { splitEntry } from "./split";
import { stripMetadataEntry } from "./strip-metadata";
import { textWatermarkEntry } from "./text-watermark";
import { CUSTOM_NODE_TYPE } from "../constants";
import type { AnyNodeCatalogueEntry, NodeCatalogue } from "../types";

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
