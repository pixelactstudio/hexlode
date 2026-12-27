import { THUMBNAIL_PIXELS } from "#/constants";

/**
 * Draws the middle of an image on a canvas and shows it. The canvas stays hidden for a file the
 * browser cannot decode, such as a PDF or a JPEG XL image. A canvas needs no `img-src` in the page's
 * Content Security Policy, which an image with a `blob:` address would.
 */
export async function drawThumbnail(canvas: HTMLCanvasElement, file: File) {
  try {
    const bitmap = await createImageBitmap(file, { resizeHeight: THUMBNAIL_PIXELS, resizeQuality: "high" });
    const side = Math.min(bitmap.width, bitmap.height);
    const [x, y] = [(bitmap.width - side) / 2, (bitmap.height - side) / 2];
    canvas.width = THUMBNAIL_PIXELS;
    canvas.height = THUMBNAIL_PIXELS;
    canvas.getContext("2d")?.drawImage(bitmap, x, y, side, side, 0, 0, THUMBNAIL_PIXELS, THUMBNAIL_PIXELS);
    bitmap.close();
    canvas.hidden = false;
  } catch {
    // The row reads well without one.
  }
}
