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
/** At full size one step of a 50 megapixel photo is 200 MB of pixels, so the cache holds two. */
export const PREVIEW_FULL_CACHE_BUDGET_BYTES = 512 * 1024 ** 2;
/** Thumbnails kept in the worker, at most 0.8 MB each, so an unchanged node is not drawn again. */
export const PREVIEW_KEPT_THUMBNAILS = 64;
/** Images kept for the Viewer, at most 16 MB each: an output, its reference and two before them. */
export const PREVIEW_KEPT_VIEWS = 4;
/**
 * A full-size preview worker silent for this long after its render was replaced is inside a long
 * encode, which nothing can stop, so a new worker takes over.
 */
export const PREVIEW_STUCK_MS = 700;
/** The Studio renders its previews this long after a change, however many more follow. */
export const PREVIEW_THROTTLE_MS = 80;
/**
 * While changes keep coming, a render gets this long to show the node in the Viewer before the
 * next one replaces it. Without it, dragging a slider would replace every render unseen.
 */
export const PREVIEW_PATIENCE_MS = 400;

/** Live previews run on a copy of the sample image scaled to this longest edge. */
export const PREVIEW_SAMPLE_EDGE = 1024;
/** The image on a Studio node is up to 224 pixels wide; this keeps it sharp on dense screens. */
export const PREVIEW_THUMBNAIL_EDGE = 448;
/**
 * The Viewer shows a node's output up to this longest edge: the sample's size, with room for nodes
 * that enlarge it, such as Pixel-art upscale.
 */
export const PREVIEW_VIEW_EDGE = 2048;
/** The same for a sample kept at full size, whose pixels are shown one to one. */
export const PREVIEW_FULL_VIEW_EDGE = 8192;
/** Data a node makes, such as a palette or a snippet, shows up to this many characters. */
export const PREVIEW_TEXT_CHARACTERS = 4000;
