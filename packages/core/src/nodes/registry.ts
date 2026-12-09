import type { AnyNodeDefinition, NodeRegistry } from "../engine/types.ts";
import { adjustNode } from "./definitions/adjust.ts";
import { autoTrimNode } from "./definitions/auto-trim.ts";
import { backgroundNode } from "./definitions/background.ts";
import { bestFormatNode } from "./definitions/best-format.ts";
import { borderNode } from "./definitions/border.ts";
import { compressToSizeNode } from "./definitions/compress-to-size.ts";
import { contactSheetNode } from "./definitions/contact-sheet.ts";
import { convertNode } from "./definitions/convert.ts";
import { cropNode } from "./definitions/crop.ts";
import { deduplicateNode } from "./definitions/deduplicate.ts";
import { faviconNode } from "./definitions/favicon.ts";
import { filesNode } from "./definitions/files.ts";
import { filterNode } from "./definitions/filter.ts";
import { filtersNode } from "./definitions/filters.ts";
import { imageWatermarkNode } from "./definitions/image-watermark.ts";
import { imagesToPdfNode } from "./definitions/images-to-pdf.ts";
import { optimizePngNode } from "./definitions/optimize-png.ts";
import { outputNode } from "./definitions/output.ts";
import { padNode } from "./definitions/pad.ts";
import { paletteNode } from "./definitions/palette.ts";
import { compareNode, inspectNode } from "./definitions/passthrough.ts";
import { pixelArtNode } from "./definitions/pixel-art.ts";
import { placeholderNode } from "./definitions/placeholder.ts";
import { renameNode } from "./definitions/rename.ts";
import { resizeNode } from "./definitions/resize.ts";
import { responsiveSetNode } from "./definitions/responsive-set.ts";
import { rotateNode } from "./definitions/rotate.ts";
import { setCopyrightNode } from "./definitions/set-copyright.ts";
import { sharpenBlurNode } from "./definitions/sharpen-blur.ts";
import { splitNode } from "./definitions/split.ts";
import { stripMetadataNode } from "./definitions/strip-metadata.ts";
import { textWatermarkNode } from "./definitions/text-watermark.ts";

/** Node batch 1, in catalogue order. */
export const BATCH_ONE = [
  filesNode,
  filterNode,
  inspectNode,
  resizeNode,
  cropNode,
  rotateNode,
  stripMetadataNode,
  convertNode,
  compressToSizeNode,
  optimizePngNode,
  renameNode,
  outputNode,
  compareNode,
] as unknown as AnyNodeDefinition[];

/** Node batch 2, in catalogue order. */
export const BATCH_TWO = [
  deduplicateNode,
  autoTrimNode,
  padNode,
  pixelArtNode,
  splitNode,
  adjustNode,
  filtersNode,
  sharpenBlurNode,
  backgroundNode,
  textWatermarkNode,
  imageWatermarkNode,
  borderNode,
] as unknown as AnyNodeDefinition[];

/** Node batch 3, in catalogue order. */
export const BATCH_THREE = [
  setCopyrightNode,
  bestFormatNode,
  responsiveSetNode,
  faviconNode,
  placeholderNode,
  paletteNode,
  contactSheetNode,
  imagesToPdfNode,
] as unknown as AnyNodeDefinition[];

/** Every product node. */
export const PRODUCT_NODES = [...BATCH_ONE, ...BATCH_TWO, ...BATCH_THREE];

export function createRegistry(nodes: AnyNodeDefinition[]): NodeRegistry {
  const byType = new Map(nodes.map((node) => [node.type, node]));
  return { get: (type) => byType.get(type), list: () => [...byType.values()] };
}

export const productRegistry = createRegistry(PRODUCT_NODES);
