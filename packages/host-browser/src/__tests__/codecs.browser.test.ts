import { describe, expect, it } from "vite-plus/test";

import { fixtureBytes, near, pixelAt } from "@hexlode/core/testing";

import { browserCodecs } from "#/codecs";

describe("the browser's codecs", () => {
  it.each(["cmyk.jpg", "ycck.jpg"])("decode %s to RGB, as the native engine does", async (name) => {
    const pixels = await browserCodecs.decode("jpeg", await fixtureBytes(name));
    expect([pixels.width, pixels.height]).toEqual([60, 44]);
    // One colour in each quarter, so rows read at the wrong step show up.
    for (const [x, y, ...colour] of [
      [12, 10, 0, 255, 255],
      [48, 10, 255, 0, 255],
      [12, 34, 255, 255, 0],
      [48, 34, 0, 0, 128],
    ]) {
      expect(near(pixelAt({ pixels }, x, y), [...colour, 255], 6), `${x}, ${y}`).toBe(true);
    }
  });
});
