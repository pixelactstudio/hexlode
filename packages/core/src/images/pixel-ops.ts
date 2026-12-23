import type { Pixels } from "./types.ts";

function blank(width: number, height: number): Pixels {
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}

export function crop(pixels: Pixels, x: number, y: number, width: number, height: number) {
  const output = blank(width, height);
  const source = new Uint32Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height);
  const target = new Uint32Array(output.data.buffer);
  for (let row = 0; row < height; row += 1) {
    const start = (y + row) * pixels.width + x;
    target.set(source.subarray(start, start + width), row * width);
  }
  return output;
}

/** Quarter turns read down columns, so they go block by block to stay within the processor's cache. */
const REMAP_BLOCK = 64;

/**
 * Builds an image by walking the source: the first output pixel comes from `start`, and each step
 * right or down moves `right` or `down` source pixels on. Used by the rotations and flips below.
 */
function remap(pixels: Pixels, width: number, height: number, start: number, right: number, down: number) {
  const output = blank(width, height);
  const source = new Uint32Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height);
  const target = new Uint32Array(output.data.buffer);
  for (let top = 0; top < height; top += REMAP_BLOCK) {
    const bottom = Math.min(height, top + REMAP_BLOCK);
    for (let left = 0; left < width; left += REMAP_BLOCK) {
      const end = Math.min(width, left + REMAP_BLOCK);
      for (let y = top; y < bottom; y += 1) {
        let from = start + y * down + left * right;
        for (let x = left; x < end; x += 1) {
          target[y * width + x] = source[from] ?? 0;
          from += right;
        }
      }
    }
  }
  return output;
}

/** Rotates clockwise by a multiple of 90 degrees. */
export function rotate(pixels: Pixels, degrees: 0 | 90 | 180 | 270) {
  const { width: w, height: h } = pixels;
  if (degrees === 90) return remap(pixels, h, w, (h - 1) * w, -w, 1);
  if (degrees === 180) return remap(pixels, w, h, h * w - 1, -1, -w);
  if (degrees === 270) return remap(pixels, h, w, w - 1, w, -1);
  return pixels;
}

export function flip(pixels: Pixels, direction: "horizontal" | "vertical") {
  const { width: w, height: h } = pixels;
  return direction === "horizontal"
    ? remap(pixels, w, h, w - 1, -1, w)
    : remap(pixels, w, h, (h - 1) * w, 1, -w);
}

/** Turns stored pixels upright according to an EXIF orientation tag. */
export function applyOrientation(pixels: Pixels, orientation: number) {
  switch (orientation) {
    case 2:
      return flip(pixels, "horizontal");
    case 3:
      return rotate(pixels, 180);
    case 4:
      return flip(pixels, "vertical");
    case 5:
      return flip(rotate(pixels, 90), "horizontal");
    case 6:
      return rotate(pixels, 90);
    case 7:
      return flip(rotate(pixels, 270), "horizontal");
    case 8:
      return rotate(pixels, 270);
    default:
      return pixels;
  }
}

export function hasTransparency(pixels: Pixels) {
  const { data } = pixels;
  for (let index = 3; index < data.length; index += 4) {
    if ((data[index] ?? 255) < 255) return true;
  }
  return false;
}

/** Width and height as a viewer shows them, after the orientation tag. */
export function displaySize(meta: { width?: number; height?: number; orientation?: number }) {
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  return (meta.orientation ?? 1) >= 5 ? { width: height, height: width } : { width, height };
}
