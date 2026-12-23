/**
 * Building images from parts: blank canvases, placing one image over another, and replacing
 * transparency. Plain TypeScript on RGBA pixels, so it runs the same in every worker.
 */
import type { Rgba } from "./colour.ts";
import type { Pixels } from "./types.ts";

export function canvas(width: number, height: number, colour: Rgba = [0, 0, 0, 0]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  const [red, green, blue, alpha] = colour;
  if (red || green || blue || alpha) {
    const packed = new Uint32Array(data.buffer);
    data.set([red, green, blue, alpha]);
    // An empty canvas has no first pixel, and filling it changes nothing.
    packed.fill(packed[0] ?? 0);
  }
  return { data, width, height };
}

/** Blends one pixel over another with source-over compositing, in place. */
function blendAt(target: Uint8ClampedArray, at: number, red: number, green: number, blue: number, alpha: number) {
  if (alpha <= 0) return;
  if (alpha >= 255) {
    target[at] = red;
    target[at + 1] = green;
    target[at + 2] = blue;
    target[at + 3] = 255;
    return;
  }
  // `at` is a pixel inside `target`, so the `?? 0` never applies.
  const a = alpha / 255;
  const below = (target[at + 3] ?? 0) / 255;
  const rest = 1 - a;
  const out = a + below * rest;
  if (out <= 0) return;
  target[at] = (red * a + (target[at] ?? 0) * below * rest) / out;
  target[at + 1] = (green * a + (target[at + 1] ?? 0) * below * rest) / out;
  target[at + 2] = (blue * a + (target[at + 2] ?? 0) * below * rest) / out;
  target[at + 3] = out * 255;
}

/** Draws `top` over `base` at (x, y), clipped to `base`, scaling top's alpha by `opacity`. */
export function drawOver(base: Pixels, top: Pixels, x: number, y: number, opacity = 1) {
  const left = Math.max(0, x);
  const right = Math.min(base.width, x + top.width);
  const upper = Math.max(0, y);
  const lower = Math.min(base.height, y + top.height);
  const { data } = top;
  const target = base.data;
  // Clipped to both images, so the `?? 0` never applies.
  for (let row = upper; row < lower; row += 1) {
    const end = ((row - y) * top.width + (right - x)) * 4;
    let from = ((row - y) * top.width + (left - x)) * 4;
    let at = (row * base.width + left) * 4;
    while (from < end) {
      const alpha = data[from + 3] ?? 0;
      if (alpha === 255 && opacity >= 1) {
        // Copies the whole run of opaque pixels at once, which for a photo is the whole row.
        let stop = from + 4;
        while (stop < end && data[stop + 3] === 255) stop += 4;
        target.set(data.subarray(from, stop), at);
        at += stop - from;
        from = stop;
        continue;
      }
      if (alpha > 0) {
        blendAt(target, at, data[from] ?? 0, data[from + 1] ?? 0, data[from + 2] ?? 0, alpha * opacity);
      }
      from += 4;
      at += 4;
    }
  }
  return base;
}

/** The image over a solid colour, fully opaque when the colour is. */
export function flatten(pixels: Pixels, colour: Rgba) {
  return drawOver(canvas(pixels.width, pixels.height, colour), pixels, 0, 0);
}

/**
 * Rounds the corners with radius `radius`, smoothing the arc by how much of each pixel it
 * covers. Outside the arc, pixels become `fill`, or transparent when `fill` is null.
 */
export function roundCorners(pixels: Pixels, radius: number, fill: Rgba | null): Pixels {
  const { width, height } = pixels;
  const data = new Uint8ClampedArray(pixels.data);
  const r = Math.min(radius, width / 2, height / 2);
  if (r <= 0) return { data, width, height };
  const span = Math.ceil(r);
  const corners = [
    { x0: 0, y0: 0, cx: r, cy: r },
    { x0: width - span, y0: 0, cx: width - r, cy: r },
    { x0: 0, y0: height - span, cx: r, cy: height - r },
    { x0: width - span, y0: height - span, cx: width - r, cy: height - r },
  ];
  for (const { x0, y0, cx, cy } of corners) {
    for (let y = y0; y < y0 + span; y += 1) {
      for (let x = x0; x < x0 + span; x += 1) {
        const inside = (x + 0.5 - cx) * (x0 === 0 ? -1 : 1) <= 0 || (y + 0.5 - cy) * (y0 === 0 ? -1 : 1) <= 0;
        if (inside) continue;
        const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const coverage = Math.min(1, Math.max(0, r - distance + 0.5));
        if (coverage >= 1) continue;
        const at = (y * width + x) * 4;
        // Every corner lies inside the image, so the `?? 0` never applies.
        const alpha = data[at + 3] ?? 0;
        if (!fill) {
          data[at + 3] = alpha * coverage;
          continue;
        }
        const red = data[at] ?? 0;
        const green = data[at + 1] ?? 0;
        const blue = data[at + 2] ?? 0;
        data.set(fill, at);
        blendAt(data, at, red, green, blue, alpha * coverage);
      }
    }
  }
  return { data, width, height };
}
