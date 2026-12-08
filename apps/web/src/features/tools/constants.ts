import type { ToolGroup } from "#/features/tools/types";

/**
 * The tools list on the home page, grouped by the job people come for. Quick tools and built-in
 * tools sit side by side: to the person using them, both are tools. Four groups of at most four
 * keep the list on one screen.
 */
export const TOOL_GROUPS: readonly ToolGroup[] = [
  { label: "Convert", tools: ["convert", "heic-to-jpg", "webp-to-jpg", "jpg-to-pdf"] },
  { label: "Size and shape", tools: ["compress", "resize", "crop", "rotate"] },
  { label: "Mark and clean", tools: ["watermark-photos", "add-logo-to-photos", "strip-metadata"] },
  { label: "For the web", tools: ["instagram-no-crop", "favicon-generator"] },
];
