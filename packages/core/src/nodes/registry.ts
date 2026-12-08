import type { AnyNodeDefinition, NodeRegistry } from "#/engine/types";
import { adjustNode } from "#/nodes/definitions/adjust";
import { autoTrimNode } from "#/nodes/definitions/auto-trim";
import { backgroundNode } from "#/nodes/definitions/background";
import { bestFormatNode } from "#/nodes/definitions/best-format";
import { borderNode } from "#/nodes/definitions/border";
import { compressToSizeNode } from "#/nodes/definitions/compress-to-size";
import { contactSheetNode } from "#/nodes/definitions/contact-sheet";
import { convertNode } from "#/nodes/definitions/convert";
import { cropNode } from "#/nodes/definitions/crop";
import { deduplicateNode } from "#/nodes/definitions/deduplicate";
import { faviconNode } from "#/nodes/definitions/favicon";
import { filesNode } from "#/nodes/definitions/files";
import { filterNode } from "#/nodes/definitions/filter";
import { filtersNode } from "#/nodes/definitions/filters";
import { imageWatermarkNode } from "#/nodes/definitions/image-watermark";
import { imagesToPdfNode } from "#/nodes/definitions/images-to-pdf";
import { optimizePngNode } from "#/nodes/definitions/optimize-png";
import { outputNode } from "#/nodes/definitions/output";
import { padNode } from "#/nodes/definitions/pad";
import { paletteNode } from "#/nodes/definitions/palette";
import { compareNode, inspectNode } from "#/nodes/definitions/passthrough";
import { pixelArtNode } from "#/nodes/definitions/pixel-art";
import { placeholderNode } from "#/nodes/definitions/placeholder";
import { renameNode } from "#/nodes/definitions/rename";
import { resizeNode } from "#/nodes/definitions/resize";
import { responsiveSetNode } from "#/nodes/definitions/responsive-set";
import { rotateNode } from "#/nodes/definitions/rotate";
import { setCopyrightNode } from "#/nodes/definitions/set-copyright";
import { sharpenBlurNode } from "#/nodes/definitions/sharpen-blur";
import { splitNode } from "#/nodes/definitions/split";
import { stripMetadataNode } from "#/nodes/definitions/strip-metadata";
import { textWatermarkNode } from "#/nodes/definitions/text-watermark";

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
