import { asciiBytes, concatBytes, startsWithAscii, viewOf } from "./bytes.ts";
import type { ImageMetadata, MetadataPart } from "./types.ts";

const EXIF_ID = "Exif\0\0";
const XMP_ID = "http://ns.adobe.com/xap/1.0/\0";
const ICC_ID = "ICC_PROFILE\0";
const MAX_SEGMENT_PAYLOAD = 65533;
const ICC_CHUNK = MAX_SEGMENT_PAYLOAD - ICC_ID.length - 2;

interface Segment {
  marker: number;
  start: number;
  end: number;
  payload: Uint8Array;
}

function segments(bytes: Uint8Array) {
  const found: Segment[] = [];
  const view = viewOf(bytes);
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    // Any number of 0xff bytes may stand before a marker.
    if (bytes[offset + 1] === 0xff) {
      offset += 1;
      continue;
    }
    const marker = view.getUint8(offset + 1);
    if (marker === 0xda) break;
    const length = view.getUint16(offset + 2);
    const end = offset + 2 + length;
    found.push({ marker, start: offset, end, payload: bytes.subarray(offset + 4, end) });
    offset = end;
  }
  return { found, scanStart: offset };
}

export function readJpegMetadata(bytes: Uint8Array): ImageMetadata {
  const metadata: ImageMetadata = {};
  const icc: { index: number; data: Uint8Array }[] = [];
  for (const { marker, payload } of segments(bytes).found) {
    if (marker === 0xe1 && startsWithAscii(payload, EXIF_ID)) {
      metadata.exif = payload.slice(EXIF_ID.length);
    } else if (marker === 0xe1 && startsWithAscii(payload, XMP_ID)) {
      metadata.xmp = new TextDecoder().decode(payload.subarray(XMP_ID.length));
    } else if (marker === 0xe2 && startsWithAscii(payload, ICC_ID)) {
      icc.push({ index: payload[ICC_ID.length] ?? 0, data: payload.slice(ICC_ID.length + 2) });
    }
  }
  if (icc.length > 0) {
    metadata.icc = concatBytes(icc.toSorted((a, b) => a.index - b.index).map(({ data }) => data));
  }
  return metadata;
}

function segment(marker: number, payload: Uint8Array) {
  const length = payload.length + 2;
  return concatBytes([Uint8Array.from([0xff, marker, length >> 8, length & 0xff]), payload]);
}

/**
 * The picture alone: the file up to its end marker, without APP segments and comments between the
 * scans. Phones and cameras put more behind the end marker, such as the video of a motion photo, a
 * preview or a second picture, each with a location of its own.
 */
export function cutJpegAttachments(bytes: Uint8Array) {
  const { scanStart } = segments(bytes);
  if (bytes[scanStart] !== 0xff || bytes[scanStart + 1] !== 0xda) return bytes;
  const view = viewOf(bytes);
  const kept: Uint8Array[] = [];
  let from = 0;
  let at = scanStart;
  while (at + 1 < bytes.length) {
    const marker = view.getUint8(at + 1);
    if (bytes[at] !== 0xff) {
      const next = bytes.indexOf(0xff, at);
      if (next < 0) break;
      at = next;
    } else if (marker === 0xd9) {
      kept.push(bytes.subarray(from, at + 2));
      return concatBytes(kept);
    } else if (marker === 0xff) {
      at += 1;
    } else if (marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      // A 0xff in the image data is followed by 0, and restart markers have no length.
      at += 2;
    } else {
      if (at + 4 > bytes.length) break;
      const end = at + 2 + Math.max(2, view.getUint16(at + 2));
      if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
        kept.push(bytes.subarray(from, at));
        from = end;
      }
      at = end;
    }
  }
  kept.push(bytes.subarray(from));
  return concatBytes(kept);
}

/**
 * Replaces the metadata segments. Keeps JFIF (APP0), Adobe (APP14) and every non-APP segment;
 * drops other APP segments and comments, which can hold names, places or captions.
 */
export function writeJpegMetadata(bytes: Uint8Array, metadata: ImageMetadata) {
  const dropped: MetadataPart[] = [];
  const { found, scanStart } = segments(bytes);
  const kept = found.filter(({ marker }) => marker === 0xe0 || marker === 0xee || (marker < 0xe0 && marker !== 0xfe));
  const jfif = kept.filter(({ marker }) => marker === 0xe0);
  const rest = kept.filter(({ marker }) => marker !== 0xe0);
  const inserted: Uint8Array[] = [];
  if (metadata.exif) {
    const payload = concatBytes([asciiBytes(EXIF_ID), metadata.exif]);
    if (payload.length <= MAX_SEGMENT_PAYLOAD) inserted.push(segment(0xe1, payload));
    else dropped.push("exif");
  }
  if (metadata.xmp) {
    const payload = concatBytes([asciiBytes(XMP_ID), new TextEncoder().encode(metadata.xmp)]);
    if (payload.length <= MAX_SEGMENT_PAYLOAD) inserted.push(segment(0xe1, payload));
    else dropped.push("xmp");
  }
  if (metadata.icc) {
    const count = Math.ceil(metadata.icc.length / ICC_CHUNK);
    if (count <= 255) {
      for (let index = 0; index < count; index += 1) {
        const data = metadata.icc.subarray(index * ICC_CHUNK, (index + 1) * ICC_CHUNK);
        inserted.push(segment(0xe2, concatBytes([asciiBytes(ICC_ID), Uint8Array.from([index + 1, count]), data])));
      }
    } else dropped.push("icc");
  }
  const slice = ({ start, end }: Segment) => bytes.subarray(start, end);
  return {
    bytes: concatBytes([
      bytes.subarray(0, 2),
      ...jfif.map(slice),
      ...inserted,
      ...rest.map(slice),
      bytes.subarray(scanStart),
    ]),
    dropped,
  };
}
