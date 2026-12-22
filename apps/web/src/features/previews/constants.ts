/**
 * The longest edge of the previews drawn for files the browser cannot show, such as HEIC. One
 * preview serves the file list's thumbnail and its full-size view.
 */
export const FILE_PREVIEW_EDGE = 1600;
/** Shown when the preview worker crashes without saying why. */
export const PREVIEW_STOPPED_MESSAGE = "The preview stopped. Choose the sample again to retry.";
/**
 * The Viewer's diff multiplies each pixel's largest channel difference by this, so a change of a
 * few levels, as lossy encoding makes, still shows.
 */
export const DIFF_GAIN = 12;

/** Live previews keep their own small cache in memory. */
export const PREVIEW_CACHE_BUDGET_BYTES = 256 * 1024 ** 2;

/** Live previews run on a copy of the sample image scaled to this longest edge. */
export const PREVIEW_SAMPLE_EDGE = 1024;
/** The image on a Studio node is up to 224 pixels wide; this keeps it sharp on dense screens. */
export const PREVIEW_THUMBNAIL_EDGE = 448;
/**
 * The Viewer shows a node's output up to this longest edge: the sample's size, with room for nodes
 * that enlarge it, such as Pixel-art upscale.
 */
export const PREVIEW_VIEW_EDGE = 2048;
/** Data a node makes, such as a palette or a snippet, shows up to this many characters. */
export const PREVIEW_TEXT_CHARACTERS = 4000;
