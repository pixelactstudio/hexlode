/**
 * jSquash, with the browser's own decoder for CMYK JPEGs: mozjpeg cannot turn them into RGB, and
 * the native engine can.
 */
import { jsquashCodecs } from "@hexlode/core/codecs";
import { jpegComponents, jpegIsComplete } from "@hexlode/core/file-items";
import { type Codecs, type Pixels, writeMetadata } from "@hexlode/core/images";

async function decodeCmyk(data: Uint8Array): Promise<Pixels> {
  // Without its EXIF and ICC segments the browser neither turns nor colour-manages the picture,
  // which gives the native engine's pixels. The Adobe segment, which says how the inks are stored, stays.
  const { bytes } = await writeMetadata("jpeg", data, {});
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
  try {
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (!context) throw new Error("CMYK images need canvas support.");
    context.drawImage(bitmap, 0, 0);
    const { data: pixels, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { data: pixels, width, height };
  } finally {
    bitmap.close();
  }
}

export const browserCodecs: Codecs = {
  ...jsquashCodecs,
  decode(format, data) {
    // The browser shows what there is of a cut-off file, so only a whole one goes to it.
    if (format === "jpeg" && jpegComponents(data) === 4 && jpegIsComplete(data)) return decodeCmyk(data);
    return jsquashCodecs.decode(format, data);
  },
};
