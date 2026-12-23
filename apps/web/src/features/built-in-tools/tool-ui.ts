import { FileText, ImageDown, ImagePlus, Smartphone, Stamp } from "lucide-react";
import type { ComponentType, SVGProps } from "react";

import type { BuiltInToolSlug } from "#/features/built-in-tools/types";

export const BUILT_IN_TOOL_ICONS: Record<BuiltInToolSlug, ComponentType<SVGProps<SVGSVGElement>>> = {
  "heic-to-jpg": Smartphone,
  "webp-to-jpg": ImageDown,
  "jpg-to-pdf": FileText,
  "watermark-photos": Stamp,
  "add-logo-to-photos": ImagePlus,
};
