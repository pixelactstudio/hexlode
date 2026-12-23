/**
 * Images for the page to show. A photo takes a PNG encoder far longer than the step it previews, so
 * opaque pixels go into an uncompressed bitmap, which costs a copy and changes no pixel. Browsers
 * disagree on transparent bitmaps, so pixels with transparency stay PNG.
 */
import { hasTransparency, type Pixels } from "@hexlode/core/images";
import { displayBlob } from "@hexlode/host-browser";

/** The file header (14 bytes) and the BITMAPINFOHEADER (40 bytes). */
const HEADER_BYTES = 54;

function bitmap({ data, width, height }: Pixels) {
  const header = new DataView(new ArrayBuffer(HEADER_BYTES));
  header.setUint16(0, 0x424d);
  header.setUint32(2, HEADER_BYTES + data.length, true);
  header.setUint32(10, HEADER_BYTES, true);
  header.setUint32(14, HEADER_BYTES - 14, true);
  header.setInt32(18, width, true);
  // A negative height says the rows run from the top down.
  header.setInt32(22, -height, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 32, true);
  header.setUint32(34, data.length, true);
  // Bitmaps order the channels blue, green, red, then a byte that is not used.
  const body = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index += 4) {
    body[index] = data[index + 2];
    body[index + 1] = data[index + 1];
    body[index + 2] = data[index];
    body[index + 3] = 255;
  }
  return new Blob([header.buffer, body], { type: "image/bmp" });
}

/** The pixels as an image file the page can show, exact to the pixel. */
export async function shownBlob(pixels: Pixels) {
  return hasTransparency(pixels) ? displayBlob(pixels) : bitmap(pixels);
}
