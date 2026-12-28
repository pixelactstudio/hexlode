import type { ToolGroup, ToolId } from "#/features/tools/types";

/**
 * The tools list on the home page, grouped by the job people come for. Quick tools and built-in
 * tools sit side by side: to the person using them, both are tools. Three groups of at most four
 * keep the list on one screen.
 */
export const TOOL_GROUPS: readonly ToolGroup[] = [
  { label: "Convert", tone: "green", tools: ["convert", "heic-to-jpg", "webp-to-jpg", "jpg-to-pdf"] },
  { label: "Size and shape", tone: "purple", tools: ["compress", "resize", "crop", "rotate"] },
  {
    label: "Mark and clean",
    tone: "orange",
    tools: ["watermark-photos", "add-logo-to-photos", "strip-metadata"],
  },
];

/** The guide that shows a tool at work, by the end of its address. Not every tool has one. */
export const TOOL_GUIDES: Partial<Record<ToolId, string>> = {
  convert: "jpeg-webp-or-avif",
  "webp-to-jpg": "jpeg-webp-or-avif",
  "heic-to-jpg": "open-heic-photos",
  compress: "compress-a-folder",
  resize: "responsive-images",
  crop: "instagram-carousel",
  "strip-metadata": "remove-location-from-photos",
  "watermark-photos": "watermark-photos",
  "add-logo-to-photos": "watermark-photos",
};
