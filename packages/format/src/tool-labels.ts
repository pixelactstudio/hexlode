/**
 * What a pinned setting is called on a tool page when the pin has no label of its own. Keys that
 * are not listed are spelt out from their name, such as `longestEdge` as "Longest edge".
 */
export const SETTING_LABELS: Record<string, string> = {
  jpeg: "JPEG",
  webp: "WebP",
  avif: "AVIF",
  jxl: "JPEG XL",
  png: "PNG",
  keepSmaller: "Keep the original when it is smaller",
  chromaSubsampling: "Colour detail",
  targetKilobytes: "Target size in KB",
  sharpYuv: "Sharp colour conversion",
  nearLossless: "Near lossless",
  optimisationLevel: "Optimisation level",
  allowUpscale: "Allow enlarging",
};

/** Words for choice values that do not read well spelt out. */
export const OPTION_LABELS: Record<string, string> = {
  original: "Same as input",
  jpeg: "JPEG",
  png: "PNG",
  webp: "WebP",
  avif: "AVIF",
  jxl: "JPEG XL",
  qoi: "QOI",
  heic: "HEIC",
  "420": "Smaller files",
  "444": "Full colour",
};
