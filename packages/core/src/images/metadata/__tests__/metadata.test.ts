import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { inspectImageHeader } from "../../../image-input/validators.ts";
import { cutAttachments, readMetadata, writeMetadata } from "../containers.ts";
import { parseExif, setExifOrientation } from "../exif.ts";
import { stripMetadata } from "../strip.ts";

function fixture(name: string) {
  return new Uint8Array(readFileSync(new URL(`../../__tests__/fixtures/${name}`, import.meta.url)));
}

const EXPECTED = {
  make: "Hexlode Test",
  artist: "Ada Example",
  copyright: "(c) 2026 Ada Example",
  dateTaken: "2026:01:02 03:04:05",
  orientation: 1,
  location: { latitude: 51.5, longitude: -7 / 60 },
};

/** Everything from the start-of-scan marker on: the compressed image data. */
function jpegScan(bytes: Uint8Array) {
  for (let index = 2; index < bytes.length - 1; index += 1) {
    if (bytes[index] === 0xff && bytes[index + 1] === 0xda) return bytes.slice(index);
  }
  throw new Error("No scan");
}

/** RIFF chunks of a WebP file, as [type, data]. */
function webpChunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: [string, Uint8Array][] = [];
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true);
    found.push([
      String.fromCharCode(...bytes.subarray(offset, offset + 4)),
      bytes.slice(offset + 8, offset + 8 + length),
    ]);
    offset += 8 + length + (length % 2);
  }
  return found;
}

function riff(chunks: [string, Uint8Array][]) {
  const parts = chunks.flatMap(([type, data]) => {
    const head = new Uint8Array(8);
    head.set([...type].map((c) => c.charCodeAt(0)));
    new DataView(head.buffer).setUint32(4, data.length, true);
    return [head, data, new Uint8Array(data.length % 2)];
  });
  const body = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 4));
  body.set([0x57, 0x45, 0x42, 0x50]);
  let at = 4;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  const file = new Uint8Array(8 + body.length);
  file.set([0x52, 0x49, 0x46, 0x46]);
  new DataView(file.buffer).setUint32(4, body.length, true);
  file.set(body, 8);
  return file;
}

const u24 = (value: number) => [value & 0xff, (value >> 8) & 0xff, value >> 16];

/** A two-frame animated WebP of the 48 × 32 fixture, with EXIF. */
function animatedWebp(exif: Uint8Array) {
  const [[, vp8]] = webpChunks(fixture("photo.webp"));
  const frameChunk = riff([["VP8 ", vp8]]).subarray(12);
  const frame = Uint8Array.from([...u24(0), ...u24(0), ...u24(47), ...u24(31), ...u24(100), 0, ...frameChunk]);
  return riff([
    ["VP8X", Uint8Array.from([0x02 | 0x08, 0, 0, 0, ...u24(47), ...u24(31)])],
    ["ANIM", Uint8Array.from([0, 0, 0, 0, 0, 0])],
    ["ANMF", frame],
    ["ANMF", frame],
    ["EXIF", exif],
  ]);
}

describe("readMetadata", () => {
  it("reads EXIF fields and location from a JPEG", async () => {
    const metadata = await readMetadata("jpeg", fixture("photo.jpg"));
    expect(parseExif(metadata.exif)).toMatchObject(EXPECTED);
  });

  it("reads the camera orientation tag", async () => {
    const metadata = await readMetadata("jpeg", fixture("oriented.jpg"));
    expect(parseExif(metadata.exif)).toMatchObject({ orientation: 6, location: null });
  });

  it("reads EXIF from a PNG eXIf chunk", async () => {
    const metadata = await readMetadata("png", fixture("location.png"));
    expect(parseExif(metadata.exif)).toMatchObject(EXPECTED);
  });

  it("finds no metadata in files without any", async () => {
    for (const [format, name] of [
      ["png", "photo.png"],
      ["webp", "photo.webp"],
      ["jxl", "photo.jxl"],
      ["avif", "photo.avif"],
      ["qoi", "photo.qoi"],
    ] as const) {
      expect(await readMetadata(format, fixture(name))).toEqual({});
    }
  });
});

describe("stripMetadata", () => {
  it("removes only location data", async () => {
    const metadata = await readMetadata("jpeg", fixture("photo.jpg"));
    const stripped = stripMetadata(metadata, { mode: "location", keepColourProfile: true });
    expect(parseExif(stripped.exif)).toMatchObject({ ...EXPECTED, location: null, hasGps: false });
  });

  it("keeps only copyright", async () => {
    const metadata = await readMetadata("jpeg", fixture("photo.jpg"));
    const stripped = stripMetadata(metadata, { mode: "copyright", keepColourProfile: true });
    expect(parseExif(stripped.exif)).toMatchObject({
      copyright: EXPECTED.copyright,
      make: null,
      artist: null,
      dateTaken: null,
      location: null,
    });
  });

  it("removes everything, and the colour profile unless asked to keep it", () => {
    const icc = Uint8Array.from([1, 2, 3]);
    const metadata = { exif: Uint8Array.from([1]), xmp: "<x/>", icc };
    expect(stripMetadata(metadata, { mode: "all", keepColourProfile: true })).toEqual({ icc });
    expect(stripMetadata(metadata, { mode: "all", keepColourProfile: false })).toEqual({});
  });

  it("keeps a camera orientation so stripped photos still display upright", async () => {
    const metadata = await readMetadata("jpeg", fixture("oriented.jpg"));
    const stripped = stripMetadata(metadata, { mode: "all", keepColourProfile: true });
    expect(parseExif(stripped.exif)).toMatchObject({ orientation: 6, make: null, artist: null });
  });

  it("removes location properties from XMP", () => {
    const xmp =
      '<rdf:Description exif:GPSLatitude="51,30N" exif:GPSLongitude="0,7W" dc:format="image/jpeg"><photoshop:City>London</photoshop:City><dc:rights>(c) Ada</dc:rights></rdf:Description>';
    const location = stripMetadata({ xmp }, { mode: "location", keepColourProfile: true }).xmp;
    expect(location).not.toMatch(/GPS|London/);
    expect(location).toContain('dc:format="image/jpeg"');
    const copyright = stripMetadata({ xmp }, { mode: "copyright", keepColourProfile: true }).xmp;
    expect(copyright).toContain("<dc:rights>(c) Ada</dc:rights>");
    expect(copyright).not.toContain("image/jpeg");
  });
});

describe("writeMetadata", () => {
  it("rewrites JPEG metadata without touching the compressed image", async () => {
    const source = fixture("photo.jpg");
    const metadata = await readMetadata("jpeg", source);
    const stripped = stripMetadata(metadata, { mode: "location", keepColourProfile: true });
    const { bytes, dropped } = await writeMetadata("jpeg", source, stripped);
    expect(dropped).toEqual([]);
    expect(jpegScan(bytes)).toEqual(jpegScan(source));
    expect(parseExif((await readMetadata("jpeg", bytes)).exif)).toMatchObject({ location: null });
    const bare = await writeMetadata("jpeg", source, {});
    expect(await readMetadata("jpeg", bare.bytes)).toEqual({});
  });

  it.each([
    ["png", "photo.png"],
    ["webp", "photo.webp"],
    ["webp", "alpha.webp"],
    ["jxl", "photo.jxl"],
  ] as const)("adds EXIF, XMP and a colour profile to %s (%s)", async (format, name) => {
    const exif = (await readMetadata("jpeg", fixture("photo.jpg"))).exif;
    const icc = Uint8Array.from({ length: 300 }, (_, index) => index % 251);
    const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:rights>(c) Ada</dc:rights></x:xmpmeta>';
    const withIcc = format !== "jxl";
    const { bytes, dropped } = await writeMetadata(format, fixture(name), {
      exif,
      xmp,
      ...(withIcc ? { icc } : {}),
    });
    expect(dropped).toEqual([]);
    const read = await readMetadata(format, bytes);
    expect(parseExif(read.exif)).toMatchObject(EXPECTED);
    expect(read.xmp).toBe(xmp);
    if (withIcc) expect(read.icc).toEqual(icc);
    expect(inspectImageHeader(bytes.slice().buffer)).toMatchObject({
      format,
      width: 48,
      height: 32,
    });
  });

  it("rewrites metadata on an animated WebP and keeps its frames", async () => {
    const exif = (await readMetadata("jpeg", fixture("photo.jpg"))).exif as Uint8Array;
    const animated = animatedWebp(exif);
    const frames = webpChunks(animated).filter(([type]) => type === "ANMF");
    const stripped = await writeMetadata("webp", animated, {});
    expect(await readMetadata("webp", stripped.bytes)).toEqual({});
    const chunks = webpChunks(stripped.bytes);
    expect(chunks.map(([type]) => type)).toEqual(["VP8X", "ANIM", "ANMF", "ANMF"]);
    expect(chunks[0][1][0]).toBe(0x02);
    expect(chunks.filter(([type]) => type === "ANMF")).toEqual(frames);
    expect(inspectImageHeader(stripped.bytes.slice().buffer)).toMatchObject({
      format: "webp",
      width: 48,
      height: 32,
    });
    const tagged = await writeMetadata("webp", stripped.bytes, { exif });
    expect(parseExif((await readMetadata("webp", tagged.bytes)).exif)).toMatchObject(EXPECTED);
    expect(webpChunks(tagged.bytes)[0][1][0]).toBe(0x02 | 0x08);
  });

  it("reports what AVIF and QOI cannot keep", async () => {
    const exif = (await readMetadata("jpeg", fixture("photo.jpg"))).exif;
    expect((await writeMetadata("avif", fixture("photo.avif"), { exif })).dropped).toEqual(["exif"]);
    expect((await writeMetadata("qoi", fixture("photo.qoi"), { exif, xmp: "<x/>" })).dropped).toEqual(["exif", "xmp"]);
  });

  it("sets the orientation tag in place", async () => {
    const metadata = await readMetadata("jpeg", fixture("oriented.jpg"));
    expect(parseExif(setExifOrientation(metadata.exif as Uint8Array, 1)).orientation).toBe(1);
  });
});

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const bytesOf = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
const box = (type: string, body: Uint8Array) => join(Uint8Array.from([0, 0, 0, body.length + 8]), bytesOf(type), body);

describe("cutAttachments", () => {
  it("cuts the second picture and the video of a motion photo off a JPEG", () => {
    const motion = fixture("motion.jpg");
    expect(latin1(motion)).toContain("+51.5000-000.1167/");
    expect(cutAttachments("jpeg", motion)).toEqual(fixture("photo.jpg"));
    expect(cutAttachments("jpeg", fixture("photo.jpg"))).toEqual(fixture("photo.jpg"));
  });

  it("cuts comments and APP segments out from between the scans of a JPEG", () => {
    const photo = fixture("plain.jpg");
    const end = photo.length - 2;
    const comment = join(Uint8Array.from([0xff, 0xfe, 0, 8]), bytesOf("London"));
    const app = join(Uint8Array.from([0xff, 0xe5, 0, 7]), bytesOf("Paris"));
    const marked = join(photo.subarray(0, end), comment, app, photo.subarray(end));
    expect(cutAttachments("jpeg", marked)).toEqual(photo);
  });

  it("leaves a JPEG without an end marker as it is", () => {
    const cutShort = fixture("photo.jpg").slice(0, -2);
    expect(cutAttachments("jpeg", cutShort)).toEqual(cutShort);
  });

  it.each(["avif", "heic"] as const)(
    "blanks the video of a motion photo in %s and cuts what follows",
    async (format) => {
      const photo = fixture(`photo.${format}`);
      const motion = join(photo, box("mpvd", bytesOf("London video")), bytesOf("SEFT trailer"));
      const cut = cutAttachments(format, motion);
      expect(cut.subarray(0, photo.length)).toEqual(photo);
      expect(latin1(cut)).not.toMatch(/London|mpvd|SEFT/);
      expect(cut.length).toBe(photo.length + 20);
      expect(cutAttachments(format, photo)).toEqual(photo);
    },
  );

  it("keeps the offsets of an AVIF whose video comes before its picture", () => {
    const photo = fixture("photo.avif");
    const ftyp = new DataView(photo.buffer, photo.byteOffset).getUint32(0);
    const motion = join(photo.subarray(0, ftyp), box("uuid", bytesOf("London")), photo.subarray(ftyp));
    const cut = cutAttachments("avif", motion);
    expect(cut.length).toBe(motion.length);
    expect(cut.subarray(ftyp + 14)).toEqual(photo.subarray(ftyp));
    expect(latin1(cut)).not.toContain("London");
  });
});

it("drops WebP chunks that are not part of the picture", async () => {
  const picture = webpChunks(fixture("photo.webp"));
  const source = riff([...picture, ["NOTE", new TextEncoder().encode("London")]]);
  const { bytes } = await writeMetadata("webp", source, {});
  expect(webpChunks(bytes)).toEqual(picture);
});
