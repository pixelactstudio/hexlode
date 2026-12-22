/** Share of device memory the worker pool may plan to use. */
export const MEMORY_SHARE_FOR_WORKERS = 0.5;
/** A worker holds the file, its pixels and a resized or encoded copy at once. */
export const WORKER_MEMORY_PER_DECODED_BYTE = 5;
/** The same for a run that writes JPEG XL, whose encoder needs about 24 times the decoded size. */
export const JXL_WORKER_MEMORY_PER_DECODED_BYTE = 25;
/** Browsers without `navigator.deviceMemory` (Firefox, Safari) are assumed to have this much. */
export const DEFAULT_DEVICE_MEMORY_GB = 8;

/** Shown when an engine worker fails without a message, which is how a script load failure looks. */
export const ENGINE_LOAD_FAILED_MESSAGE =
  "Hexlode could not start its image engine. Check your connection and reload the page.";

/** The error of an item whose worker crashed, as when a codec aborts or memory runs out. */
export const ENGINE_CRASHED_MESSAGE = "The image engine stopped while working on this file.";

/** Tabs hold a Web Lock with this prefix and the run ID while they may still read that run's files. */
export const RUN_LOCK_PREFIX = "hexlode-run:";
