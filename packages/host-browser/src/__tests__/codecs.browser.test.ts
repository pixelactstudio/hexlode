import { describe, expect, it } from "vite-plus/test";

import { fixtureBytes, near, pixelAt } from "@hexlode/core/testing";

import { browserCodecs } from "#/codecs";

describe("the browser's codecs", () => {
  it("decode a CMYK JPEG to RGB, as the native engine does", async () => {
    const pixels = await browserCodecs.decode("jpeg", await fixtureBytes("cmyk.jpg"));
    expect([pixels.width, pixels.height]).toEqual([64, 64]);
    expect(near(pixelAt({ pixels }, 32, 32), [0, 255, 255, 255], 6)).toBe(true);
  });
});
