import {
  AppWindow,
  Blend,
  Columns2,
  CopyMinus,
  Copyright,
  Crop,
  Eraser,
  Expand,
  FileText,
  Focus,
  Grid2x2,
  Grid3x3,
  Images,
  LayoutGrid,
  Minimize2,
  MonitorSmartphone,
  PackageCheck,
  PaintBucket,
  Palette,
  Puzzle,
  Repeat2,
  RotateCw,
  Scaling,
  ScanSearch,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Split,
  SquareDashed,
  SquareRoundCorner,
  Stamp,
  TextCursorInput,
  Trophy,
  Type,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";

import type { Tone } from "#/features/app-shell/icon-tile";
import { isCustomNodeType, type NodeCategory } from "@hexlode/format";

export const NODE_ICONS: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  files: Images,
  filter: Split,
  inspect: ScanSearch,
  resize: Scaling,
  crop: Crop,
  rotate: RotateCw,
  "strip-metadata": Eraser,
  convert: Repeat2,
  "compress-to-size": Minimize2,
  "optimize-png": Sparkles,
  rename: TextCursorInput,
  output: PackageCheck,
  compare: Columns2,
  deduplicate: CopyMinus,
  "auto-trim": Shrink,
  pad: Expand,
  "pixel-art": Grid3x3,
  split: Grid2x2,
  adjust: SlidersHorizontal,
  filters: Blend,
  "sharpen-blur": Focus,
  background: PaintBucket,
  "text-watermark": Type,
  "image-watermark": Stamp,
  border: SquareRoundCorner,
  "set-copyright": Copyright,
  "best-format": Trophy,
  "responsive-set": MonitorSmartphone,
  favicon: AppWindow,
  placeholder: SquareDashed,
  palette: Palette,
  "contact-sheet": LayoutGrid,
  "images-to-pdf": FileText,
};

/** Node library categories, in the order of the node catalogue. */
export const CATEGORIES: { id: NodeCategory; label: string; short: string; tone: Tone }[] = [
  { id: "input", label: "Input and routing", short: "Input", tone: "blue" },
  { id: "size", label: "Size and shape", short: "Shape", tone: "purple" },
  { id: "colour", label: "Colour and look", short: "Colour", tone: "pink" },
  { id: "overlay", label: "Overlays", short: "Overlays", tone: "orange" },
  { id: "metadata", label: "Metadata", short: "Metadata", tone: "teal" },
  { id: "output", label: "Output and encoding", short: "Output", tone: "green" },
];

export function toneOf(category: NodeCategory | undefined): Tone {
  return CATEGORIES.find((entry) => entry.id === category)?.tone ?? "gray";
}

/** The icon of a node type: its own, or the custom node icon for any custom node. */
export function iconOf(type: string): ComponentType<SVGProps<SVGSVGElement>> | undefined {
  return NODE_ICONS[type] ?? (isCustomNodeType(type) ? Puzzle : undefined);
}

/** The icon custom nodes share. */
export const CUSTOM_NODE_ICON = Puzzle;
