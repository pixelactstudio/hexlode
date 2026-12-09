import { describe, expect, it } from "vite-plus/test";

import { offscreenTextRenderer } from "#/offscreen-text";

const options = {
  size: 32,
  colour: [255, 0, 0, 255] as [number, number, number, number],
  family: "sans-serif" as const,
  bold: false,
};

function inked(pixels: { data: Uint8ClampedArray }) {
  let count = 0;
  for (let index = 3; index < pixels.data.length; index += 4) if ((pixels.data[index] ?? 0) > 0) count += 1;
  return count;
}

describe("offscreen text renderer", () => {
  it("draws the text in its colour on a transparent background", () => {
    const pixels = offscreenTextRenderer.render("HEXLODE", options);
    expect(pixels.width).toBeGreaterThan(pixels.height);
    expect(pixels.data.length).toBe(pixels.width * pixels.height * 4);
    expect(inked(pixels)).toBeGreaterThan(50);
    // The top-left corner is padding, so it stays transparent.
    expect(pixels.data[3]).toBe(0);
    let reddest = 0;
    for (let index = 0; index < pixels.data.length; index += 4) {
      if (pixels.data[index + 3] === 255)
        reddest = Math.max(reddest, (pixels.data[index] ?? 0) - (pixels.data[index + 2] ?? 0));
    }
    expect(reddest).toBe(255);
  });

  it("makes longer text wider and larger text taller", () => {
    const short = offscreenTextRenderer.render("HEX", options);
    const long = offscreenTextRenderer.render("HEXLODE HEXLODE", options);
    const large = offscreenTextRenderer.render("HEX", { ...options, size: 64 });
    expect(long.width).toBeGreaterThan(short.width);
    expect(large.height).toBeGreaterThan(short.height);
  });

  it("turns the box with the angle", () => {
    const level = offscreenTextRenderer.render("HEXLODE", options);
    const turned = offscreenTextRenderer.render("HEXLODE", { ...options, angle: 90 });
    expect(Math.abs(turned.width - level.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(turned.height - level.width)).toBeLessThanOrEqual(1);
  });
});
