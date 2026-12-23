import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { ALL_IMAGE_TYPES } from "@hexlode/format";
import { DEFAULT_ENCODE, fileOf, loadImageItem } from "../image-item.ts";
import { prepareSources } from "../sources.ts";
import type { Codecs, EncodeOptions, ImageItem } from "../types.ts";

function fixture(name: string) {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

/** The JPEG with filler APP15 segments after SOI, pushing its frame header past `bytes`. */
function jpegWithLargeHeader(bytes: number) {
  const jpeg = fixture("photo.jpg");
  const segment = new Uint8Array(0xffff + 2);
  segment.set([0xff, 0xef, 0xff, 0xff]);
  const count = Math.ceil(bytes / segment.length);
  const padded = new Uint8Array(jpeg.length + count * segment.length);
  padded.set(jpeg.subarray(0, 2));
  for (let index = 0; index < count; index += 1) padded.set(segment, 2 + index * segment.length);
  padded.set(jpeg.subarray(2), 2 + count * segment.length);
  return padded;
}

describe("loadImageItem", () => {
  it("loads a JPEG whose frame header comes after more than 1 MB of metadata", async () => {
    const bytes = jpegWithLargeHeader(1.5 * 1024 * 1024);
    const { sources } = await prepareSources(
      [{ file: new File([bytes], "big.jpg"), relativePath: "big.jpg" }],
      ALL_IMAGE_TYPES,
    );
    expect(sources).toHaveLength(1);
    const item = await loadImageItem(bytes, "big.jpg");
    expect(item.meta).toMatchObject({ format: "jpeg", width: 48, height: 32 });
  });
});

/** The settings a PNG without an encoded file is written with. */
async function settingsUsed(encode?: EncodeOptions) {
  const used: EncodeOptions[] = [];
  const item: ImageItem = {
    meta: { kind: "image", format: "png", name: "a.png", width: 1, height: 1, source: { size: 1, format: "png" } },
    payload: {
      pixels: { data: new Uint8ClampedArray(4), width: 1, height: 1 },
      metadata: {},
      metadataChanged: true,
      encode,
    },
  };
  const codecs = {
    encode: async (settings: EncodeOptions) => {
      used.push(settings);
      return new Uint8Array(1);
    },
  } as unknown as Codecs;
  await fileOf(item, codecs);
  return used;
}

describe("fileOf", () => {
  it("writes a PNG fast unless an earlier node chose its settings", async () => {
    expect(await settingsUsed()).toMatchObject([{ format: "png", options: { optimisationLevel: 0 } }]);
    expect(await settingsUsed(DEFAULT_ENCODE.png)).toEqual([DEFAULT_ENCODE.png]);
  });
});
