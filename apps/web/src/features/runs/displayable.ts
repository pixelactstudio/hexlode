/**
 * Pictures an image element can show. Files in a format browsers cannot open, such as HEIC, are
 * drawn by a worker first.
 */
import { createThumbnailer, type Thumbnailer } from "#/features/previews/thumbnailer";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";

/** Formats every current browser can show in an image element. A worker draws the others. */
const BROWSER_FORMATS = new Set(["jpeg", "png", "webp", "avif"]);
/** Drawn previews kept while the page is open, so a list that changes does not draw again. */
const MAX_DRAWN = 64;

let thumbnailer: Thumbnailer | undefined;
const drawn = new Map<Blob, Promise<Blob>>();

export function isBrowserFormat(format: string) {
  return BROWSER_FORMATS.has(format);
}

/** A preview drawn by a worker, for a file the browser cannot show. */
export function drawnPreview(file: Blob, name: string) {
  let preview = drawn.get(file);
  if (!preview) {
    thumbnailer ??= createThumbnailer(createThumbnailWorker);
    preview = thumbnailer.render(file, name);
    drawn.set(file, preview);
    const oldest = drawn.keys().next().value;
    if (drawn.size > MAX_DRAWN && oldest !== undefined) drawn.delete(oldest);
  }
  return preview;
}

/** The file itself when the browser can show it, otherwise a drawn preview. */
export function displayableBlob(file: Blob, format: string, name: string): Promise<Blob> {
  return isBrowserFormat(format) ? Promise.resolve(file) : drawnPreview(file, name);
}
