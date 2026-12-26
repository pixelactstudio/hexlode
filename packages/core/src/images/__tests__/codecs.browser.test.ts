import { describe, expect, it } from "vite-plus/test";

import { BLUE, fixtureBytes, near, noisyPixels, pixelAt, RED } from "../../testing/harness.ts";
import { jsquashCodecs } from "../codecs.ts";

/** A JPEG of noise, so its image data is long and a part of it can be left out. */
const noisyJpeg = () =>
  jsquashCodecs.encode(
    { format: "jpeg", options: { quality: 80, progressive: false, chromaSubsampling: "420" } },
    noisyPixels(),
  );

describe("JPEG decoding", () => {
  it("refuses a cut-off file and opens one that only lacks its end marker", async () => {
    const bytes = await noisyJpeg();
    await expect(jsquashCodecs.decode("jpeg", bytes.slice(0, bytes.length / 3))).rejects.toThrow("cut off");
    const whole = await jsquashCodecs.decode("jpeg", bytes);
    const open = await jsquashCodecs.decode("jpeg", bytes.slice(0, -2));
    expect(open.data).toEqual(whole.data);
  });
});

describe("WebP decoding", () => {
  it("gives the first frame of an animation on the full canvas", async () => {
    const pixels = await jsquashCodecs.decode("webp", await fixtureBytes("animated.webp"));
    const at = (x: number, y: number) => pixelAt({ pixels }, x, y);
    expect([pixels.width, pixels.height]).toEqual([64, 48]);
    expect(at(4, 4)[3]).toBe(0);
    expect(near(at(22, 32), RED, 40)).toBe(true);
    expect(near(at(58, 32), BLUE, 40)).toBe(true);
  });
});
