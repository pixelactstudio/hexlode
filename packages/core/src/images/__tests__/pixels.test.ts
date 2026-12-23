import { describe, expect, it } from "vite-plus/test";
import { gaussianBlur } from "../blur.ts";
import { drawOver } from "../compose.ts";
import { applyOrientation } from "../pixel-ops.ts";
import type { Pixels } from "../types.ts";

/** Repeatable noise. Alpha is a mix of clear, opaque and partly transparent pixels, in runs. */
function noise(width: number, height: number, seed = 7): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state >> 8;
  };
  for (let at = 0; at < data.length; at += 4) {
    data[at] = next() & 0xff;
    data[at + 1] = next() & 0xff;
    data[at + 2] = next() & 0xff;
    const kind = Math.floor(at / 20) % 3;
    data[at + 3] = kind === 0 ? 0 : kind === 1 ? 255 : next() & 0xff;
  }
  return { data, width, height };
}

/** The box radii of the blur, for the slow version below. */
function radiiOf(sigma: number) {
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower -= 1;
  const count = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
  return [0, 1, 2].map((pass) => Math.round(Math.max(0, ((pass < count ? lower : lower + 2) - 1) / 2)));
}

/** Three box blurs of one line, each value summed afresh. */
function slowLine(values: number[], radii: number[]) {
  let line = values;
  for (const radius of radii) {
    line = line.map((_, index) => {
      let sum = 0;
      for (let step = -radius; step <= radius; step += 1) {
        sum += line[Math.min(line.length - 1, Math.max(0, index + step))];
      }
      return sum / (radius * 2 + 1);
    });
  }
  return line;
}

/** The blur by its definition: rows, then columns, on colours premultiplied by alpha. */
function slowBlur({ data, width, height }: Pixels, sigma: number) {
  const radii = radiiOf(sigma);
  const result = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      const row = Array.from({ length: width }, (_, x) => {
        const at = (y * width + x) * 4;
        return data[at + channel] * (channel === 3 ? 1 : data[at + 3] / 255);
      });
      for (const [x, value] of slowLine(row, radii).entries()) result[(y * width + x) * 4 + channel] = value;
    }
  }
  for (let x = 0; x < width; x += 1) {
    const [red, green, blue, alpha] = [0, 1, 2, 3].map((channel) =>
      slowLine(
        Array.from({ length: height }, (_, y) => result[(y * width + x) * 4 + channel]),
        radii,
      ),
    );
    for (let y = 0; y < height; y += 1) {
      const scale = alpha[y] > 0 ? 255 / alpha[y] : 0;
      result.set([red[y] * scale, green[y] * scale, blue[y] * scale, alpha[y]], (y * width + x) * 4);
    }
  }
  return result;
}

describe("gaussianBlur", () => {
  it.each([
    { name: "a small radius", width: 37, height: 21, sigma: 1.2 },
    { name: "an image one pixel high", width: 40, height: 1, sigma: 3 },
    { name: "an image one pixel wide", width: 1, height: 40, sigma: 3 },
    { name: "a radius larger than the image", width: 19, height: 9, sigma: 40 },
  ])("matches three box blurs per direction for $name", ({ width, height, sigma }) => {
    const pixels = noise(width, height);
    const before = pixels.data.slice();
    const blurred = gaussianBlur(pixels, sigma);
    const expected = slowBlur(pixels, sigma);
    let furthest = 0;
    for (let at = 0; at < expected.length; at += 4) {
      // Rounding decides the colour of an almost clear pixel, where nobody can see it.
      const channels = expected[at + 3] < 32 ? [3] : [0, 1, 2, 3];
      for (const channel of channels) {
        furthest = Math.max(furthest, Math.abs(blurred.data[at + channel] - expected[at + channel]));
      }
    }
    expect(furthest).toBeLessThanOrEqual(1);
    expect(pixels.data).toEqual(before);
  });
});

/** Source-over compositing by its definition, one pixel at a time. */
function slowDrawOver(base: Pixels, top: Pixels, x: number, y: number, opacity: number) {
  const data = base.data.slice();
  for (let row = 0; row < top.height; row += 1) {
    for (let column = 0; column < top.width; column += 1) {
      const toX = x + column;
      const toY = y + row;
      if (toX < 0 || toY < 0 || toX >= base.width || toY >= base.height) continue;
      const from = (row * top.width + column) * 4;
      const at = (toY * base.width + toX) * 4;
      const a = (top.data[from + 3] * opacity) / 255;
      const below = data[at + 3] / 255;
      const out = a + below * (1 - a);
      if (a <= 0) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        data[at + channel] = (top.data[from + channel] * a + data[at + channel] * below * (1 - a)) / out;
      }
      data[at + 3] = out * 255;
    }
  }
  return data;
}

describe("drawOver", () => {
  it.each([
    { name: "inside the base", x: 3, y: 2, opacity: 1 },
    { name: "past the top left corner", x: -5, y: -4, opacity: 1 },
    { name: "past the bottom right corner", x: 21, y: 14, opacity: 1 },
    { name: "outside the base", x: 60, y: 2, opacity: 1 },
    { name: "at half opacity", x: 3, y: 2, opacity: 0.5 },
  ])("copies opaque runs and skips clear pixels as blending would, $name", ({ x, y, opacity }) => {
    const base = noise(30, 20, 11);
    const top = noise(17, 13, 5);
    const expected = slowDrawOver(base, top, x, y, opacity);
    const { data } = drawOver(base, top, x, y, opacity);
    const furthest = data.reduce((most, value, index) => Math.max(most, Math.abs(value - expected[index])), 0);
    expect(furthest).toBeLessThanOrEqual(1);
  });
});

describe("applyOrientation", () => {
  /** Where the upright pixel (x, y) is stored, for each orientation tag, in a `w` by `h` image. */
  const stored: Record<number, (x: number, y: number, w: number, h: number) => [number, number]> = {
    2: (x, y, w) => [w - 1 - x, y],
    3: (x, y, w, h) => [w - 1 - x, h - 1 - y],
    4: (x, y, _w, h) => [x, h - 1 - y],
    5: (x, y) => [y, x],
    6: (x, y, _w, h) => [y, h - 1 - x],
    7: (x, y, w, h) => [w - 1 - y, h - 1 - x],
    8: (x, y, w) => [w - 1 - y, x],
  };

  it.each([2, 3, 4, 5, 6, 7, 8])("turns tag %i upright in an image larger than one block", (tag) => {
    const image = noise(150, 70);
    const upright = applyOrientation(image, tag);
    expect([upright.width, upright.height]).toEqual(tag >= 5 ? [70, 150] : [150, 70]);
    const expected = new Uint8ClampedArray(image.data.length);
    for (let y = 0; y < upright.height; y += 1) {
      for (let x = 0; x < upright.width; x += 1) {
        const [fromX, fromY] = stored[tag](x, y, image.width, image.height);
        const from = (fromY * image.width + fromX) * 4;
        expected.set(image.data.subarray(from, from + 4), (y * upright.width + x) * 4);
      }
    }
    expect(upright.data).toEqual(expected);
  });
});
