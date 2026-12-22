import { describe, expect, it } from "vite-plus/test";
import { jsquashCodecs } from "../codecs.ts";
import { formatsThatFit } from "../encode-limits.ts";
import { DEFAULT_ENCODE } from "../image-item.ts";

const pixels = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray() });

describe("encoder limits", () => {
  it("refuses a JPEG XL larger than the encoder's memory, saying what to do", async () => {
    await expect(jsquashCodecs.encode(DEFAULT_ENCODE.jxl, pixels(6000, 4000))).rejects.toThrow(
      "JPEG XL can be written up to 18 megapixels in a browser. Resize the image first, or choose another format.",
    );
  });

  it("leaves JPEG XL out of a choice of formats for a larger image, unless it is the only one", () => {
    expect(formatsThatFit(["webp", "jxl"], 24_000_000)).toEqual(["webp"]);
    expect(formatsThatFit(["webp", "jxl"], 18_000_000)).toEqual(["webp", "jxl"]);
    expect(formatsThatFit(["jxl"], 24_000_000)).toEqual(["jxl"]);
  });
});
