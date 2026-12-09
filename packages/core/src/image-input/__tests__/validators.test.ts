import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { ImageValidationError, inspectImageHeader } from "#/image-input/validators";

function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes.buffer;
}

function jpegHeader(width: number, height: number) {
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x00,
    0x03,
    0x11,
    0x00,
    0xff,
    0xd9,
  ]).buffer;
}

function fixture(name: string) {
  const bytes = readFileSync(new URL(`../../images/__tests__/fixtures/${name}`, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

/** Whether the header is refused as cut short, which is worth reading more of the file for. */
function isTruncated(buffer: ArrayBuffer) {
  try {
    inspectImageHeader(buffer);
  } catch (reason) {
    assert.ok(reason instanceof ImageValidationError);
    return reason.truncated;
  }
  throw new Error("The header was accepted.");
}

describe("inspectImageHeader", () => {
  it.each([
    ["photo.jpg", "jpeg", "image/jpeg"],
    ["photo.png", "png", "image/png"],
    ["photo.webp", "webp", "image/webp"],
    ["alpha.webp", "webp", "image/webp"],
    ["photo.avif", "avif", "image/avif"],
    ["photo.jxl", "jxl", "image/jxl"],
    ["photo.qoi", "qoi", ""],
  ])("reads the format and dimensions of %s", (name, format, declaredType) => {
    expect(inspectImageHeader(fixture(name), declaredType)).toMatchObject({
      format,
      width: 48,
      height: 32,
    });
  });

  it.each([
    // Coded as 64x64 and cropped to 48x32 by a clean aperture.
    ["photo.heic", "image/heic", 48, 32],
    ["alpha.heic", "image/heif", 48, 32],
    // Stored landscape and turned a quarter by its `irot` property, as phones write photos.
    ["oriented.heic", "", 32, 48],
    // A 96x64 grid of 32x32 tiles with a 24x16 thumbnail, turned a quarter.
    ["grid.heic", "image/heic", 64, 96],
  ])("reads %s as HEIC with the size it shows at", (name, declaredType, width, height) => {
    expect(inspectImageHeader(fixture(name), declaredType)).toEqual({
      format: "heic",
      mimeType: "image/heic",
      width,
      height,
      estimatedDecodeBytes: width * height * 4,
    });
  });

  it("refuses a HEIC file that says it is a JPEG", () => {
    assert.throws(
      () => inspectImageHeader(fixture("photo.heic"), "image/jpeg"),
      (error) => error instanceof ImageValidationError && error.code === "mime_mismatch",
    );
  });

  it("reads a JPEG XL codestream whose width follows from an aspect ratio", () => {
    // FF 0A, then SizeHeader: div8=1, h_div8-1=3 (height 32), ratio=4 (3:2, width 48).
    const bits = [1, 1, 1, 0, 0, 0, 0, 0, 1];
    const bytes = new Uint8Array(4);
    bytes.set([0xff, 0x0a]);
    bits.forEach((bit, index) => {
      bytes[2 + (index >> 3)] |= bit << (index & 7);
    });
    expect(inspectImageHeader(bytes.buffer)).toMatchObject({ width: 48, height: 32 });
  });

  it("refuses a file that is no supported image", () => {
    expect(() => inspectImageHeader(new TextEncoder().encode("%PDF-1.7 hello").buffer)).toThrow(
      "Choose a JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC image.",
    );
  });

  it("reads PNG and JPEG dimensions from their signatures", () => {
    assert.deepEqual(inspectImageHeader(pngHeader(1200, 800), "image/png"), {
      format: "png",
      mimeType: "image/png",
      width: 1200,
      height: 800,
      estimatedDecodeBytes: 3_840_000,
    });
    assert.equal(inspectImageHeader(jpegHeader(3000, 2000), "image/jpeg").width, 3000);
  });

  it("rejects a declared MIME type that disagrees with the signature", () => {
    assert.throws(
      () => inspectImageHeader(pngHeader(100, 100), "image/jpeg"),
      (error) => error instanceof ImageValidationError && error.code === "mime_mismatch",
    );
  });

  it("rejects truncated PNG headers", () => {
    const truncatedHeader = pngHeader(100, 100).slice(0, 24);
    assert.throws(
      () => inspectImageHeader(truncatedHeader, "image/png"),
      (error) => error instanceof ImageValidationError && error.code === "unsupported_format",
    );
  });

  // Only a header cut short is worth reading further; other refusals are final.
  it("tells a header cut short from a file that is no image", () => {
    const jpeg = new Uint8Array(jpegHeader(3000, 2000));
    expect(isTruncated(jpeg.slice(0, 2 + 4 + 8).buffer)).toBe(true);
    expect(isTruncated(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, 0, 0]).buffer)).toBe(true);
    expect(isTruncated(pngHeader(100, 100).slice(0, 24))).toBe(true);
    expect(isTruncated(fixture("photo.webp").slice(0, 20))).toBe(true);
    expect(isTruncated(fixture("photo.qoi").slice(0, 10))).toBe(true);
    expect(isTruncated(new TextEncoder().encode("%PDF-1.7 hello").buffer)).toBe(false);
    expect(isTruncated(new ArrayBuffer(24))).toBe(false);
    // A JPEG that reaches its scan without a frame header is damaged, not cut short.
    expect(isTruncated(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]).buffer)).toBe(false);
  });

  it("rejects malformed and unsafe dimensions before decode", () => {
    assert.throws(
      () => inspectImageHeader(new ArrayBuffer(24)),
      (error) => error instanceof ImageValidationError && error.code === "unsupported_format",
    );
    assert.throws(
      () => inspectImageHeader(pngHeader(16_384, 16_384), "image/png"),
      (error) => error instanceof ImageValidationError && error.code === "invalid_dimensions",
    );
  });
});
