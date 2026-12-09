import { MAX_DECODE_BYTES, MAX_IMAGE_DIMENSION, MAX_INPUT_BYTES, MAX_INPUT_MEGABYTES } from "#/image-input/constants";
import type { ImageInfo, ImageValidationErrorCode, SupportedImageFormat } from "#/image-input/types";
import { brandsOf, itemProperties, metaChildren, primaryItemId } from "#/images/isobmff";

type Dimensions = Pick<ImageInfo, "width" | "height">;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_HEADER_LENGTH = 33;
const PNG_IHDR_DATA_LENGTH = 13;
const JPEG_START_OF_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
const JXL_CONTAINER_SIGNATURE = [0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
const AVIF_BRANDS = new Set(["avif", "avis"]);
/** HEVC-coded HEIF brands, then the generic HEIF brands for files that only name those. */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

export const IMAGE_MIME_TYPES: Record<SupportedImageFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  jxl: "image/jxl",
  qoi: "image/qoi",
  heic: "image/heic",
};

export const IMAGE_EXTENSIONS: Record<SupportedImageFormat, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  avif: "avif",
  jxl: "jxl",
  qoi: "qoi",
  heic: "heic",
};

export class ImageValidationError extends Error {
  /**
   * The header of a known format ran out of bytes, so reading more of the file may succeed. Every
   * other refusal is final, so a caller never reads a whole file that is no image.
   */
  readonly truncated: boolean;
  readonly code: ImageValidationErrorCode;

  constructor(code: ImageValidationErrorCode, message: string, { truncated = false }: { truncated?: boolean } = {}) {
    super(message);
    this.name = "ImageValidationError";
    this.code = code;
    this.truncated = truncated;
  }
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, start: number, length: number) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function malformed(format: string): never {
  throw new ImageValidationError("unsupported_format", `The ${format} header is malformed.`);
}

/** The header continues past the bytes given. */
function headerTruncated(format: string): never {
  throw new ImageValidationError("unsupported_format", `The ${format} header is truncated.`, {
    truncated: true,
  });
}

function readPng(bytes: Uint8Array): Dimensions | null {
  if (!startsWith(bytes, PNG_SIGNATURE)) return null;
  if (bytes.length < PNG_HEADER_LENGTH) headerTruncated("PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(bytes, 12, 4) !== "IHDR" || view.getUint32(8) !== PNG_IHDR_DATA_LENGTH) {
    malformed("PNG");
  }
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function readJpeg(bytes: Uint8Array): Dimensions | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset < bytes.length) {
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined) break;
    // The scan or the end came before any frame header.
    if (marker === 0xd9 || marker === 0xda) malformed("JPEG");
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const segmentLength = view.getUint16(offset);
    if (segmentLength < 2) malformed("JPEG");
    if (offset + segmentLength > bytes.length) break;
    if (JPEG_START_OF_FRAME_MARKERS.has(marker)) {
      if (segmentLength < 7) malformed("JPEG");
      return {
        height: view.getUint16(offset + 3),
        width: view.getUint16(offset + 5),
      };
    }
    offset += segmentLength;
  }
  // Large thumbnails can push the frame header past the bytes read so far.
  headerTruncated("JPEG");
}

function readWebp(bytes: Uint8Array): Dimensions | null {
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  if (bytes.length < 30) headerTruncated("WebP");
  const chunk = ascii(bytes, 12, 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u24 = (at: number) => view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
  if (chunk === "VP8X") return { width: u24(24) + 1, height: u24(27) + 1 };
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) malformed("WebP");
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 ") {
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) malformed("WebP");
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  }
  malformed("WebP");
}

function readAvif(bytes: Uint8Array): Dimensions | null {
  if (ascii(bytes, 4, 4) !== "ftyp") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ftypSize = view.getUint32(0);
  const brands = [ascii(bytes, 8, 4)];
  for (let at = 16; at + 4 <= Math.min(ftypSize, bytes.length); at += 4) {
    brands.push(ascii(bytes, at, 4));
  }
  if (!brands.some((brand) => AVIF_BRANDS.has(brand))) return null;
  // The first `ispe` property holds the primary image size, and can follow the image data.
  for (let at = ftypSize; at + 20 <= bytes.length; at += 1) {
    if (bytes[at] === 0x69 && ascii(bytes, at, 4) === "ispe") {
      return { width: view.getUint32(at + 8), height: view.getUint32(at + 12) };
    }
  }
  headerTruncated("AVIF");
}

/**
 * HEIC sizes come from the primary item's properties, in their listed order: `ispe` gives the
 * coded size, a clean aperture (`clap`) crops it, and a quarter turn (`irot`) swaps it. Decoders
 * apply all three, so this is the size the image shows and decodes at.
 */
function readHeic(bytes: Uint8Array): Dimensions | null {
  const brands = brandsOf(bytes);
  if (!brands.some((brand) => HEIC_BRANDS.has(brand))) return null;
  const children = metaChildren(bytes);
  // The `meta` box can follow the image data.
  if (!children) headerTruncated("HEIC");
  const primary = primaryItemId(bytes, children);
  if (primary === null) malformed("HEIC");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: Dimensions | null = null;
  for (const property of itemProperties(bytes, children, primary)) {
    if (property.type === "ispe" && property.end - property.start >= 12) {
      size = {
        width: view.getUint32(property.start + 4),
        height: view.getUint32(property.start + 8),
      };
    } else if (property.type === "clap" && size && property.end - property.start >= 16) {
      const fraction = (at: number) =>
        Math.round(view.getUint32(property.start + at) / (view.getUint32(property.start + at + 4) || 1));
      size = { width: fraction(0), height: fraction(8) };
    } else if (property.type === "irot" && size && (bytes[property.start] ?? 0) % 2 === 1) {
      size = { width: size.height, height: size.width };
    }
  }
  if (!size) malformed("HEIC");
  return size;
}

class BitReader {
  private position = 0;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  read(count: number) {
    let value = 0;
    for (let index = 0; index < count; index += 1) {
      const byte = this.bytes[this.position >> 3];
      if (byte === undefined) headerTruncated("JPEG XL");
      value |= ((byte >> (this.position & 7)) & 1) << index;
      this.position += 1;
    }
    return value >>> 0;
  }
}

const JXL_RATIOS: [number, number][] = [
  [1, 1],
  [12, 10],
  [4, 3],
  [3, 2],
  [16, 9],
  [5, 4],
  [2, 1],
];

function readJxlSize(codestream: Uint8Array): Dimensions {
  const reader = new BitReader(codestream.subarray(2));
  const dimension = () => {
    const selector = reader.read(2);
    const bits = selector === 0 ? 9 : selector === 1 ? 13 : selector === 2 ? 18 : 30;
    return reader.read(bits) + 1;
  };
  const small = reader.read(1) === 1;
  const height = small ? (reader.read(5) + 1) * 8 : dimension();
  // Ratio 0 means the width is stored; 1 to 7 pick an aspect ratio.
  const aspect = JXL_RATIOS[reader.read(3) - 1];
  if (aspect) {
    const [numerator, denominator] = aspect;
    return { width: Math.floor((height * numerator) / denominator), height };
  }
  return { width: small ? (reader.read(5) + 1) * 8 : dimension(), height };
}

function readJxl(bytes: Uint8Array): Dimensions | null {
  if (bytes[0] === 0xff && bytes[1] === 0x0a) return readJxlSize(bytes);
  if (!startsWith(bytes, JXL_CONTAINER_SIGNATURE)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    if (type === "jxlc") return readJxlSize(bytes.subarray(at + 8));
    if (type === "jxlp") return readJxlSize(bytes.subarray(at + 12));
    if (size < 8) malformed("JPEG XL");
    at += size;
  }
  headerTruncated("JPEG XL");
}

function readQoi(bytes: Uint8Array): Dimensions | null {
  if (ascii(bytes, 0, 4) !== "qoif") return null;
  if (bytes.length < 14) headerTruncated("QOI");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(4), height: view.getUint32(8) };
}

const READERS: [SupportedImageFormat, (bytes: Uint8Array) => Dimensions | null][] = [
  ["png", readPng],
  ["jpeg", readJpeg],
  ["webp", readWebp],
  ["avif", readAvif],
  ["jxl", readJxl],
  ["qoi", readQoi],
  ["heic", readHeic],
];

function estimateDecodeBytes(width: number, height: number) {
  const estimatedDecodeBytes = width * height * 4;
  const dimensionsAreUnsafe =
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    !Number.isSafeInteger(estimatedDecodeBytes) ||
    estimatedDecodeBytes > MAX_DECODE_BYTES;
  if (dimensionsAreUnsafe) {
    throw new ImageValidationError(
      "invalid_dimensions",
      "The image dimensions are too large to process safely on this device.",
    );
  }
  return estimatedDecodeBytes;
}

const DECLARED_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/heif": "image/heic",
  "image/heic-sequence": "image/heic",
  "image/heif-sequence": "image/heic",
};

function normalizeDeclaredType(type: string) {
  return DECLARED_ALIASES[type] ?? type;
}

/**
 * Finds the format and dimensions from the first bytes of a file and refuses files that are not a
 * supported image or are too large to decode safely.
 */
export function inspectImageHeader(buffer: ArrayBuffer, declaredType = "", fileSize?: number) {
  if ((fileSize ?? buffer.byteLength) > MAX_INPUT_BYTES) {
    throw new ImageValidationError("file_too_large", `Choose an image smaller than ${MAX_INPUT_MEGABYTES} MB.`);
  }
  const bytes = new Uint8Array(buffer);
  for (const [format, read] of READERS) {
    const dimensions = read(bytes);
    if (!dimensions) continue;
    const mimeType = IMAGE_MIME_TYPES[format];
    const declared = normalizeDeclaredType(declaredType);
    const knownDeclared = Object.values(IMAGE_MIME_TYPES).includes(declared);
    if (knownDeclared && declared !== mimeType) {
      throw new ImageValidationError(
        "mime_mismatch",
        `The file contents are ${format.toUpperCase()}, but the file reports a different type.`,
      );
    }
    return {
      format,
      mimeType,
      ...dimensions,
      estimatedDecodeBytes: estimateDecodeBytes(dimensions.width, dimensions.height),
    } satisfies ImageInfo;
  }
  throw new ImageValidationError("unsupported_format", "Choose a JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC image.");
}
