/**
 * Gaussian blur, approximated by three box blurs per direction, and unsharp-mask sharpening.
 * Colours are premultiplied by alpha while blurring, so edges next to transparent pixels keep
 * their colour instead of darkening.
 */
import type { Pixels } from "./types.ts";

const PASSES = 3;

/** Box widths whose three passes approximate a Gaussian with this standard deviation. */
function boxRadii(sigma: number) {
  const ideal = Math.sqrt((12 * sigma * sigma) / PASSES + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower -= 1;
  const upper = lower + 2;
  const lowerCount = Math.round(
    (12 * sigma * sigma - PASSES * lower * lower - 4 * PASSES * lower - 3 * PASSES) / (-4 * lower - 4),
  );
  return Array.from({ length: PASSES }, (_, pass) => Math.max(0, ((pass < lowerCount ? lower : upper) - 1) / 2));
}

/** Columns blurred together, so the vertical pass reads along rows and stays in the cache. */
const COLUMNS_PER_STRIP = 16;

/**
 * Box-blurs `length` steps of `lanes` values each from `from` into `to`, repeating the first and
 * last step past the ends. `sums` holds a running sum per lane.
 */
function boxPass(
  from: Float32Array,
  to: Float32Array,
  sums: Float64Array,
  length: number,
  lanes: number,
  radius: number,
) {
  const width = radius * 2 + 1;
  const last = (length - 1) * lanes;
  // Every offset is clamped to the line, so the `?? 0` in this file never applies.
  sums.fill(0);
  for (let index = -radius; index <= radius; index += 1) {
    const at = Math.min(last, Math.max(0, index * lanes));
    for (let lane = 0; lane < lanes; lane += 1) sums[lane] = (sums[lane] ?? 0) + (from[at + lane] ?? 0);
  }
  for (let at = 0; at <= last; at += lanes) {
    const enters = Math.min(last, at + (radius + 1) * lanes);
    const leaves = Math.max(0, at - radius * lanes);
    for (let lane = 0; lane < lanes; lane += 1) {
      const sum = sums[lane] ?? 0;
      to[at + lane] = sum / width;
      sums[lane] = sum + ((from[enters + lane] ?? 0) - (from[leaves + lane] ?? 0));
    }
  }
}

/** Runs every box pass over the line and returns the buffer that ends up holding the result. */
function blurLine(
  line: Float32Array,
  scratch: Float32Array,
  sums: Float64Array,
  length: number,
  lanes: number,
  radii: number[],
) {
  let from = line;
  let to = scratch;
  for (const radius of radii) {
    if (radius === 0) continue;
    boxPass(from, to, sums, length, lanes, radius);
    [from, to] = [to, from];
  }
  return from;
}

export function gaussianBlur(pixels: Pixels, sigma: number): Pixels {
  const { width, height, data: source } = pixels;
  if (sigma <= 0) return { data: new Uint8ClampedArray(source), width, height };
  const data = new Uint8ClampedArray(source.length);
  const radii = boxRadii(sigma).map(Math.round);
  const stripLanes = COLUMNS_PER_STRIP * 4;
  const size = Math.max(width * 4, height * stripLanes);
  const line = new Float32Array(size);
  const scratch = new Float32Array(size);

  const rowSums = new Float64Array(4);
  const stride = width * 4;
  for (let row = 0; row < data.length; row += stride) {
    for (let x = 0; x < stride; x += 4) {
      const opacity = source[row + x + 3] ?? 0;
      const alpha = opacity / 255;
      line[x] = (source[row + x] ?? 0) * alpha;
      line[x + 1] = (source[row + x + 1] ?? 0) * alpha;
      line[x + 2] = (source[row + x + 2] ?? 0) * alpha;
      line[x + 3] = opacity;
    }
    const blurred = blurLine(line, scratch, rowSums, width, 4, radii);
    for (let x = 0; x < stride; x += 1) data[row + x] = blurred[x] ?? 0;
  }

  const stripSums = new Float64Array(stripLanes);
  for (let left = 0; left < stride; left += stripLanes) {
    const lanes = Math.min(stripLanes, stride - left);
    for (let y = 0; y < height; y += 1) {
      const from = y * stride + left;
      const to = y * lanes;
      for (let lane = 0; lane < lanes; lane += 1) line[to + lane] = data[from + lane] ?? 0;
    }
    const blurred = blurLine(line, scratch, stripSums, height, lanes, radii);
    for (let y = 0; y < height; y += 1) {
      const from = y * lanes;
      const to = y * stride + left;
      for (let lane = 0; lane < lanes; lane += 4) {
        const alpha = blurred[from + lane + 3] ?? 0;
        const scale = alpha > 0 ? 255 / alpha : 0;
        data[to + lane] = (blurred[from + lane] ?? 0) * scale;
        data[to + lane + 1] = (blurred[from + lane + 1] ?? 0) * scale;
        data[to + lane + 2] = (blurred[from + lane + 2] ?? 0) * scale;
        data[to + lane + 3] = alpha;
      }
    }
  }
  return { data, width, height };
}

/** Unsharp mask: adds `amount` times the difference between the image and its blur. */
export function sharpen(pixels: Pixels, sigma: number, amount: number): Pixels {
  const blurred = gaussianBlur(pixels, sigma);
  const source = pixels.data;
  const data = new Uint8ClampedArray(source.length);
  for (let at = 0; at < source.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      // Both images have the same size, so the `?? 0` never applies.
      const value = source[at + channel] ?? 0;
      data[at + channel] = value + (value - (blurred.data[at + channel] ?? 0)) * amount;
    }
    data[at + 3] = source[at + 3] ?? 0;
  }
  return { data, width: pixels.width, height: pixels.height };
}
