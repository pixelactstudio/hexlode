import { adjustEntry } from "./adjust.ts";
import { autoTrimEntry } from "./auto-trim.ts";
import { backgroundEntry } from "./background.ts";
import { bestFormatEntry } from "./best-format.ts";
import { borderEntry } from "./border.ts";
import { compressToSizeEntry } from "./compress-to-size.ts";
import { contactSheetEntry } from "./contact-sheet.ts";
import { convertEntry } from "./convert.ts";
import { cropEntry } from "./crop.ts";
import { deduplicateEntry } from "./deduplicate.ts";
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

const byType = new Map(BUILT_IN_NODES.map((entry) => [entry.type, entry]));

/** The catalogue the format checks files against. */
export const NODE_CATALOGUE: NodeCatalogue = {
  get: (type) => byType.get(type),
  list: () => [...BUILT_IN_NODES],
};
