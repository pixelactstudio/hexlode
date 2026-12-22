import type { EncodableFormat } from "../engine/types.ts";
import { FORMAT_NAMES } from "./image-item.ts";

/**
 * The most pixels each encoder takes. JPEG XL needs about 96 bytes per pixel at every effort, and
 * a WebAssembly module holds at most 2 GB: 18 megapixels fit, 21 do not.
 */
const MAX_ENCODE_PIXELS: Partial<Record<EncodableFormat, number>> = { jxl: 18_000_000 };

function fits(format: EncodableFormat, pixels: number) {
  return pixels <= (MAX_ENCODE_PIXELS[format] ?? Number.POSITIVE_INFINITY);
}

/** The formats that can hold an image of this many pixels, or all of them when none can. */
export function formatsThatFit<F extends EncodableFormat>(formats: F[], pixels: number): F[] {
  const fitting = formats.filter((format) => fits(format, pixels));
  return fitting.length > 0 ? fitting : formats;
}

/** Refuses an image too large for its encoder, which would otherwise abort with no reason. */
export function assertEncodable(format: EncodableFormat, pixels: number) {
  if (fits(format, pixels)) return;
  const most = (MAX_ENCODE_PIXELS[format] ?? 0) / 1_000_000;
  throw new Error(
    `${FORMAT_NAMES[format]} can be written up to ${most} megapixels in a browser. Resize the image first, or choose another format.`,
  );
}
