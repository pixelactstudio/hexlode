import {
  ArrowDown,
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Crop,
  Dot,
  Eraser,
  Minimize2,
  Repeat2,
  RotateCw,
  Scaling,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";

import type { CropToolSettings, QuickTool, TargetFormat } from "#/features/quick-tools/tools";

export const QUICK_TOOL_ICONS: Record<QuickTool, ComponentType<SVGProps<SVGSVGElement>>> = {
  convert: Repeat2,
  compress: Minimize2,
  resize: Scaling,
  crop: Crop,
  rotate: RotateCw,
  "strip-metadata": Eraser,
};

/** Quick tools grouped the way the navigation and the home page list them. */
export const QUICK_TOOL_GROUPS: { label: string; tools: QuickTool[] }[] = [
  { label: "Format and size", tools: ["convert", "compress"] },
  { label: "Shape", tools: ["resize", "crop", "rotate"] },
  { label: "Metadata", tools: ["strip-metadata"] },
];

/** The formats a quick tool converts to, with their names and a hint each. */
export const FORMAT_OPTIONS: {
  value: TargetFormat;
  label: string;
  /** Fits the format switch on narrow panels. */
  short: string;
  hint: string;
}[] = [
  { value: "webp", label: "WebP", short: "WebP", hint: "Small files that open in every browser." },
  { value: "jpeg", label: "JPEG", short: "JPEG", hint: "Photos that open everywhere." },
  { value: "avif", label: "AVIF", short: "AVIF", hint: "The smallest files. Slower to save." },
  { value: "png", label: "PNG", short: "PNG", hint: "Lossless and keeps transparency." },
  {
    value: "jxl",
    label: "JPEG XL",
    short: "JXL",
    hint: "JPEG XL: small files, but few apps open them yet.",
  },
  { value: "qoi", label: "QOI", short: "QOI", hint: "Fast and lossless, but rarely supported." },
];

/** The crop positions, in reading order, with their arrows. */
export const POSITIONS: {
  value: CropToolSettings["position"];
  label: string;
  icon: typeof ArrowUp;
}[] = [
  { value: "top-left", label: "Top left", icon: ArrowUpLeft },
  { value: "top", label: "Top", icon: ArrowUp },
  { value: "top-right", label: "Top right", icon: ArrowUpRight },
  { value: "left", label: "Left", icon: ArrowLeft },
  { value: "center", label: "Centre", icon: Dot },
  { value: "right", label: "Right", icon: ArrowRight },
  { value: "bottom-left", label: "Bottom left", icon: ArrowDownLeft },
  { value: "bottom", label: "Bottom", icon: ArrowDown },
  { value: "bottom-right", label: "Bottom right", icon: ArrowDownRight },
];

/** What Strip Metadata removes. */
export const STRIP_MODES = [
  {
    value: "all",
    label: "All metadata",
    description: "Camera, dates, location and names.",
  },
  {
    value: "location",
    label: "Only location",
    description: "GPS and place names. Keeps the rest.",
  },
  {
    value: "copyright",
    label: "All but copyright",
    description: "Keeps only the copyright notice.",
  },
] as const;
