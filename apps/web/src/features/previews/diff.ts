/**
 * Where two images of the same size differ. Unchanged pixels stay transparent, so the image can
 * show dimmed underneath; changed ones run from faint red for the smallest change to solid yellow,
 * so the noise of lossy encoding does not hide the image.
 */
import type { Pixels } from "@hexlode/core/images";
import { DIFF_GAIN } from "#/features/previews/constants";

export interface PixelDiff {
  pixels: Pixels;
  /** Pixels that differ in any channel, including alpha. */
  changed: number;
  total: number;
  /** The largest difference in one channel, 0 to 255. */
  max: number;
}

/** The share of the ramp a one-level change already gets, so it reads as red, not black. */
const FLOOR = 0.15;
/** The opacity of the smallest change, out of 255. */
const MIN_ALPHA = 64;

export function diffPixels(output: Pixels, reference: Pixels): PixelDiff {
  if (output.width !== reference.width || output.height !== reference.height) {
    throw new Error("A diff needs two images of the same size.");
  }
  const a = output.data;
  const b = reference.data;
  const data = new Uint8ClampedArray(a.length);
  let changed = 0;
  let max = 0;
  for (let index = 0; index < a.length; index += 4) {
    const difference = Math.max(
      Math.abs(a[index] - b[index]),
      Math.abs(a[index + 1] - b[index + 1]),
      Math.abs(a[index + 2] - b[index + 2]),
      Math.abs(a[index + 3] - b[index + 3]),
    );
    if (difference === 0) continue;
    changed += 1;
    if (difference > max) max = difference;
    const strength = Math.min(1, (difference * DIFF_GAIN) / 255);
    const heat = FLOOR + (1 - FLOOR) * strength;
    data[index] = 255;
    data[index + 1] = Math.round(48 + 207 * heat);
    data[index + 2] = Math.round(72 * (1 - heat));
    data[index + 3] = Math.round(MIN_ALPHA + (255 - MIN_ALPHA) * strength);
  }
  return {
    pixels: { data, width: output.width, height: output.height },
    changed,
    total: a.length / 4,
    max,
  };
}
