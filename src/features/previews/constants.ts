/**
 * The longest edge of the previews drawn for files the browser cannot show, such as HEIC. One
 * preview serves the file list's thumbnail and its full-size view.
 */
export const FILE_PREVIEW_EDGE = 1600
/** Shown when the preview worker crashes without saying why. */
export const PREVIEW_STOPPED_MESSAGE = 'The preview stopped. Choose the sample again to retry.'
/**
 * The Viewer's diff multiplies each pixel's largest channel difference by this, so a change of a
 * few levels, as lossy encoding makes, still shows.
 */
export const DIFF_GAIN = 12
