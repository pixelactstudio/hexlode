import type { Codecs, Pixels } from "#/images/types";

/** Scales pixels down so the longest edge is at most `edge`. Never enlarges. */
export async function scaleDown(pixels: Pixels, edge: number, codecs: Codecs) {
  const scale = Math.min(1, edge / Math.max(pixels.width, pixels.height));
  if (scale === 1) return pixels;
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  return codecs.resize(pixels, width, height, "triangle");
}
