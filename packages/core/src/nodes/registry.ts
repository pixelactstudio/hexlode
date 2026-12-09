import type { AnyNodeDefinition, NodeRegistry } from "../engine/types";
import { adjustNode } from "./definitions/adjust";
import { autoTrimNode } from "./definitions/auto-trim";
import { backgroundNode } from "./definitions/background";
import { bestFormatNode } from "./definitions/best-format";
import { borderNode } from "./definitions/border";
import { compressToSizeNode } from "./definitions/compress-to-size";
import { contactSheetNode } from "./definitions/contact-sheet";
import { convertNode } from "./definitions/convert";
import { cropNode } from "./definitions/crop";
import { deduplicateNode } from "./definitions/deduplicate";
import { faviconNode } from "./definitions/favicon";
import { filesNode } from "./definitions/files";
import { filterNode } from "./definitions/filter";
import { filtersNode } from "./definitions/filters";
import { imageWatermarkNode } from "./definitions/image-watermark";
import { imagesToPdfNode } from "./definitions/images-to-pdf";
import { optimizePngNode } from "./definitions/optimize-png";
import { outputNode } from "./definitions/output";
import { padNode } from "./definitions/pad";
import { paletteNode } from "./definitions/palette";
import { compareNode, inspectNode } from "./definitions/passthrough";
import { pixelArtNode } from "./definitions/pixel-art";
import { placeholderNode } from "./definitions/placeholder";
import { renameNode } from "./definitions/rename";
import { resizeNode } from "./definitions/resize";
import { responsiveSetNode } from "./definitions/responsive-set";
import { rotateNode } from "./definitions/rotate";
import { setCopyrightNode } from "./definitions/set-copyright";
import { sharpenBlurNode } from "./definitions/sharpen-blur";
import { splitNode } from "./definitions/split";
import { stripMetadataNode } from "./definitions/strip-metadata";
import { textWatermarkNode } from "./definitions/text-watermark";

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
