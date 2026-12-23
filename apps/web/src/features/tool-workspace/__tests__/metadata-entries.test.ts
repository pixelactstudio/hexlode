import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { type ImageMetadata, readMetadata, type StripOptions } from "@hexlode/core/images";
import { metadataEntries } from "#/features/tool-workspace/metadata-entries";

function fixture(name: string) {
  const path = `../../../../../../packages/core/src/images/__tests__/fixtures/${name}`;
  return readMetadata("jpeg", new Uint8Array(readFileSync(new URL(path, import.meta.url))));
}

const kept = (metadata: ImageMetadata, options: StripOptions) =>
  metadataEntries(metadata, options)
    .filter((entry) => entry.kept)
    .map((entry) => entry.id);

describe("the metadata a file holds", () => {
  it("names the place, camera, date, author and copyright of a photo", async () => {
    const entries = metadataEntries(await fixture("photo.jpg"), { mode: "all", keepColourProfile: true });
    expect(Object.fromEntries(entries.map((entry) => [entry.id, entry.value]))).toEqual({
      location: "51.5000° N, 0.1167° W",
      camera: "Hexlode Test",
      taken: "2026-01-02 03:04",
      author: "Ada Example",
      copyright: "(c) 2026 Ada Example",
    });
  });

  it("marks what each setting keeps", async () => {
    const photo = await fixture("photo.jpg");
    expect(kept(photo, { mode: "all", keepColourProfile: true })).toEqual([]);
    expect(kept(photo, { mode: "location", keepColourProfile: true })).toEqual([
      "camera",
      "taken",
      "author",
      "copyright",
    ]);
    expect(kept(photo, { mode: "copyright", keepColourProfile: true })).toEqual(["copyright"]);
  });

  it("follows the colour profile setting", () => {
    const metadata = { icc: new Uint8Array(200) };
    expect(kept(metadata, { mode: "all", keepColourProfile: true })).toEqual(["profile"]);
    expect(kept(metadata, { mode: "all", keepColourProfile: false })).toEqual([]);
  });

  it("reads what XMP holds, and drops its edits but not its copyright", () => {
    const metadata = {
      xmp: [
        '<rdf:Description xmp:CreatorTool="Darkroom 4" photoshop:City="Oslo">',
        "<dc:rights><rdf:Alt><rdf:li>Ada Example</rdf:li></rdf:Alt></dc:rights>",
        "<dc:title>Harbour</dc:title>",
        "</rdf:Description>",
      ].join(""),
    };
    const entries = metadataEntries(metadata, { mode: "copyright", keepColourProfile: true });
    expect(entries.map(({ id, value, kept: isKept }) => [id, value, isKept])).toEqual([
      ["location", "Where the photo was taken", false],
      ["copyright", "Ada Example", true],
      ["software", "Darkroom 4", false],
      ["xmp", "Titles, keywords or editing history", false],
    ]);
  });

  it("is empty for a file without any", async () => {
    expect(metadataEntries(await fixture("plain.jpg"), { mode: "all", keepColourProfile: true })).toEqual([]);
  });
});
