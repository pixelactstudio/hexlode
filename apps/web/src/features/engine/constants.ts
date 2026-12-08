export const GIGABYTE = 1024 ** 3

/** The step cache budget unless the user changes it in settings. */
export const DEFAULT_STEP_CACHE_BUDGET_BYTES = 5 * GIGABYTE
export const MIN_STEP_CACHE_BUDGET_BYTES = 0.5 * GIGABYTE
export const MAX_STEP_CACHE_BUDGET_BYTES = 100 * GIGABYTE

/** Live previews keep their own small cache in memory. */
export const PREVIEW_CACHE_BUDGET_BYTES = 256 * 1024 ** 2

/** Share of device memory the worker pool may plan to use. */
export const MEMORY_SHARE_FOR_WORKERS = 0.5
/** A worker holds the file, its pixels and a resized or encoded copy at once. */
export const WORKER_MEMORY_PER_DECODED_BYTE = 5
/** Browsers without `navigator.deviceMemory` (Firefox, Safari) are assumed to have this much. */
export const DEFAULT_DEVICE_MEMORY_GB = 8

/** Live previews run on a copy of the sample image scaled to this longest edge. */
export const PREVIEW_SAMPLE_EDGE = 1024
export const PREVIEW_THUMBNAIL_EDGE = 192
/**
 * The Viewer shows a node's output up to this longest edge: the sample's size, with room for nodes
 * that enlarge it, such as Pixel-art upscale.
 */
export const PREVIEW_VIEW_EDGE = 2048
/** Data a node makes, such as a palette or a snippet, shows up to this many characters. */
export const PREVIEW_TEXT_CHARACTERS = 4000

/** Shown when an engine worker fails without a message, which is how a script load failure looks. */
export const ENGINE_LOAD_FAILED_MESSAGE =
  'Hexlode could not start its image engine. Check your connection and reload the page.'

/** The error of an item whose worker crashed, as when a codec aborts or memory runs out. */
export const ENGINE_CRASHED_MESSAGE = 'The image engine stopped while working on this file.'

/** Tabs hold a Web Lock with this prefix and the run ID while they may still read that run's files. */
export const RUN_LOCK_PREFIX = 'hexlode-run:'
