/**
 * Runs a custom node's module on one image: a fresh instance per call, the settings and pixels
 * copied in through `hexlode_alloc`, `hexlode_process` called once, and the output checked and
 * copied out. Runs on the calling thread; a host bounds the time by running it in a worker.
 */
import { MAX_CUSTOM_NODE_SETTINGS_BYTES } from "@hexlode/format";

import { OUTPUT_HEADER_BYTES } from "#/custom-nodes/constants";
import { CustomNodeError } from "#/custom-nodes/errors";
import {
  callGuest,
  checkMemory,
  type GuestExports,
  instantiateGuest,
  readGuestBytes,
  unpackPointer,
} from "#/custom-nodes/module";
import { MAX_DECODE_BYTES, MAX_IMAGE_DIMENSION } from "#/image-input/constants";

/** Pixels as a custom node sees them: RGBA8, row by row, without padding. */
export interface RgbaImage<Buffer extends ArrayBufferLike = ArrayBufferLike> {
  width: number;
  height: number;
  data: Uint8ClampedArray<Buffer>;
}

function isDimension(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_DIMENSION;
}

/** Whether an image of this size may enter or leave a custom node. */
export function fitsPixelLimits(width: number, height: number) {
  return isDimension(width) && isDimension(height) && width * height * 4 <= MAX_DECODE_BYTES;
}

/** Copies bytes into memory the module allocated for them and returns where they went. */
function copyIn(guest: GuestExports, bytes: Uint8Array): number {
  const allocated = callGuest(() => guest.alloc(bytes.byteLength));
  checkMemory(guest.memory);
  if (typeof allocated !== "number") {
    throw new CustomNodeError("bad_signature", "The module's hexlode_alloc did not return a pointer.");
  }
  const pointer = allocated >>> 0;
  if (pointer === 0 || pointer + bytes.byteLength > guest.memory.buffer.byteLength) {
    throw new CustomNodeError("out_of_memory", "The custom node could not allocate memory for its input.");
  }
  new Uint8Array(guest.memory.buffer, pointer, bytes.byteLength).set(bytes);
  return pointer;
}

/**
 * Processes one image with a compiled module. The settings are the node's settings as JSON, already
 * checked against the module's manifest. Throws a `CustomNodeError` when the module fails or returns
 * something that is not an image within the pixel limits.
 */
export async function processWithModule(
  module: WebAssembly.Module,
  settingsJson: string,
  image: RgbaImage,
): Promise<RgbaImage<ArrayBuffer>> {
  const { width, height, data } = image;
  if (!fitsPixelLimits(width, height) || data.byteLength !== width * height * 4) {
    throw new RangeError("The image does not fit the limits of a custom node.");
  }
  const settings = new TextEncoder().encode(settingsJson);
  if (settings.byteLength > MAX_CUSTOM_NODE_SETTINGS_BYTES) {
    throw new RangeError("The custom node's settings are larger than 16 KB.");
  }

  const guest = await instantiateGuest(module);
  const settingsPointer = copyIn(guest, settings);
  const rgbaPointer = copyIn(guest, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  const result = callGuest(() =>
    guest.process(settingsPointer, settings.byteLength, width, height, rgbaPointer, data.byteLength),
  );
  checkMemory(guest.memory);
  if (typeof result !== "bigint") {
    throw new CustomNodeError("bad_signature", "The module's hexlode_process did not return an i64.");
  }
  if (result < 0n) {
    throw new CustomNodeError("guest_error", `The custom node reported error ${result.toString()}.`);
  }

  const { pointer, length } = unpackPointer(result);
  const header = length >= OUTPUT_HEADER_BYTES ? readGuestBytes(guest.memory, pointer, OUTPUT_HEADER_BYTES) : null;
  if (!header) throw new CustomNodeError("bad_output", "The custom node's output lies outside its memory.");
  const view = new DataView(header.buffer);
  const outWidth = view.getUint32(0, true);
  const outHeight = view.getUint32(4, true);
  if (!fitsPixelLimits(outWidth, outHeight)) {
    throw new CustomNodeError("bad_output", "The custom node returned an image outside the pixel limits.");
  }
  const pixelBytes = outWidth * outHeight * 4;
  if (length !== OUTPUT_HEADER_BYTES + pixelBytes) {
    throw new CustomNodeError("bad_output", "The custom node's output length does not match its dimensions.");
  }
  const pixels = readGuestBytes(guest.memory, pointer + OUTPUT_HEADER_BYTES, pixelBytes);
  if (!pixels) throw new CustomNodeError("bad_output", "The custom node's output lies outside its memory.");
  return { width: outWidth, height: outHeight, data: new Uint8ClampedArray(pixels.buffer) };
}
