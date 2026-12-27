import { ascii, asciiBytes, concatBytes, startsWithAscii, u32le, viewOf } from "./bytes.ts";
import type { ImageMetadata } from "./types.ts";

interface Chunk {
  type: string;
  data: Uint8Array;
}

function chunks(bytes: Uint8Array) {
  const view = viewOf(bytes);
  const found: Chunk[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    found.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += 8 + length + (length % 2);
  }
  return found;
}

function chunk(type: string, data: Uint8Array) {
  const padding = data.length % 2 ? Uint8Array.of(0) : new Uint8Array(0);
  return concatBytes([asciiBytes(type), u32le(data.length), data, padding]);
}

export function readWebpMetadata(bytes: Uint8Array): ImageMetadata {
  const metadata: ImageMetadata = {};
  for (const { type, data } of chunks(bytes)) {
    if (type === "EXIF") {
      metadata.exif = startsWithAscii(data, "Exif\0\0") ? data.slice(6) : data.slice();
    }
    if (type === "XMP ") metadata.xmp = new TextDecoder().decode(data);
    if (type === "ICCP") metadata.icc = data.slice();
  }
  return metadata;
}

const ALPHA_FLAG = 0x10;
const ANIMATION_FLAG = 0x02;

function canvasOf(all: Chunk[], image: Chunk[]) {
  // Animated files keep their frames in ANMF chunks; the canvas is only in VP8X.
  const vp8x = all.find(({ type }) => type === "VP8X");
  if (vp8x) {
    // A missing byte reads as 0, as the bitwise operators would treat it.
    const byte = (index: number) => vp8x.data[index] ?? 0;
    return {
      width: (byte(4) | (byte(5) << 8) | (byte(6) << 16)) + 1,
      height: (byte(7) | (byte(8) << 8) | (byte(9) << 16)) + 1,
      alpha: (byte(0) & ALPHA_FLAG) !== 0,
      animated: (byte(0) & ANIMATION_FLAG) !== 0,
    };
  }
  const vp8l = image.find(({ type }) => type === "VP8L");
  if (vp8l) {
    const bits = viewOf(vp8l.data).getUint32(1, true);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      alpha: ((bits >>> 28) & 1) === 1,
      animated: false,
    };
  }
  const vp8 = image.find(({ type }) => type === "VP8 ");
  if (!vp8) throw new Error("The WebP file has no image data.");
  const view = viewOf(vp8.data);
  return {
    width: view.getUint16(6, true) & 0x3fff,
    height: view.getUint16(8, true) & 0x3fff,
    alpha: image.some(({ type }) => type === "ALPH"),
    animated: false,
  };
}

/** A 24-bit little-endian number. A missing byte reads as 0. */
const u24 = (data: Uint8Array, at: number) =>
  (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8) | ((data[at + 2] ?? 0) << 16);

/**
 * The first frame of an animated WebP as a still file, with its place on the canvas, or undefined
 * for a still image. The WebP decoder refuses animations.
 */
export function firstWebpFrame(bytes: Uint8Array) {
  const all = chunks(bytes);
  const vp8x = all.find(({ type }) => type === "VP8X");
  const anmf = all.find(({ type }) => type === "ANMF");
  if (!vp8x || !anmf || ((vp8x.data[0] ?? 0) & ANIMATION_FLAG) === 0) return undefined;
  const { data } = anmf;
  // A frame is a 16-byte header, then the chunks of a still image. `chunks` starts at byte 12.
  const image = chunks(data.subarray(4)).filter(({ type }) => ["ALPH", "VP8 ", "VP8L"].includes(type));
  const body = image.map((part) => chunk(part.type, part.data));
  if (image.some(({ type }) => type === "ALPH")) {
    // Separate alpha needs the extended header: the flag, then the frame's size.
    body.unshift(chunk("VP8X", concatBytes([Uint8Array.of(ALPHA_FLAG, 0, 0, 0), data.subarray(6, 12)])));
  }
  const file = concatBytes([asciiBytes("WEBP"), ...body]);
  return {
    still: concatBytes([asciiBytes("RIFF"), u32le(file.length), file]),
    x: u24(data, 0) * 2,
    y: u24(data, 3) * 2,
    width: u24(vp8x.data, 4) + 1,
    height: u24(vp8x.data, 7) + 1,
  };
}

/** The chunks that make up the picture. Any other chunk can hold anything, so a rewrite drops it. */
const IMAGE_CHUNKS = new Set(["ALPH", "ANIM", "ANMF", "VP8 ", "VP8L"]);

export function writeWebpMetadata(bytes: Uint8Array, metadata: ImageMetadata) {
  const all = chunks(bytes);
  const image = all.filter(({ type }) => IMAGE_CHUNKS.has(type));
  const hasMetadata = Boolean(metadata.exif || metadata.xmp || metadata.icc);
  const canvas = canvasOf(all, image);
  const needsExtended = hasMetadata || canvas.animated || image.some(({ type }) => type === "ALPH");
  const body: Uint8Array[] = [];
  if (needsExtended) {
    const header = new Uint8Array(10);
    header[0] =
      (metadata.icc ? 0x20 : 0) |
      (canvas.alpha ? ALPHA_FLAG : 0) |
      (metadata.exif ? 0x08 : 0) |
      (metadata.xmp ? 0x04 : 0) |
      (canvas.animated ? ANIMATION_FLAG : 0);
    const view = viewOf(header);
    view.setUint16(4, (canvas.width - 1) & 0xffff, true);
    header[6] = (canvas.width - 1) >> 16;
    view.setUint16(7, (canvas.height - 1) & 0xffff, true);
    header[9] = (canvas.height - 1) >> 16;
    body.push(chunk("VP8X", header));
  }
  if (metadata.icc) body.push(chunk("ICCP", metadata.icc));
  for (const part of image) body.push(chunk(part.type, part.data));
  if (metadata.exif) body.push(chunk("EXIF", metadata.exif));
  if (metadata.xmp) body.push(chunk("XMP ", new TextEncoder().encode(metadata.xmp)));
  const content = concatBytes([asciiBytes("WEBP"), ...body]);
  return {
    bytes: concatBytes([asciiBytes("RIFF"), u32le(content.length), content]),
    dropped: [],
  };
}
