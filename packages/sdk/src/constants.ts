/** The element's tag. */
export const TAG_NAME = "hexlode-drop";

/** Events the element dispatches. They bubble and cross shadow roots. */
export const PROCESSING_EVENT = "hexlode-drop:processing";
export const PROCESSED_EVENT = "hexlode-drop:processed";
export const ERROR_EVENT = "hexlode-drop:error";

/** The types of an inline pipeline's `<script>`. The second was the only one up to version 0.2. */
export const INLINE_PIPELINE_TYPES = ["application/json", "application/hexlode+json"];

/** The engine worker's source, beside this module, and the file the worker build writes. */
export const WORKER_SOURCE_FILE = "sdk.worker.ts";
export const WORKER_BUILD_FILE = "sdk.worker.js";
export const WORKER_NAME = "hexlode-sdk";

/** The button text when the page sets no `label`. */
export const DEFAULT_LABEL = "Choose images";

/** The side of a processed file's thumbnail, twice the size it shows at, for sharp screens. */
export const THUMBNAIL_PIXELS = 88;

/** Files the element takes in one go: 1 without `multiple`, this many with it unless `max-files` says. */
export const DEFAULT_MAX_FILES = 10;
/** `max-files` cannot go above this. */
export const MAX_FILES_LIMIT = 100;

const MEGABYTE = 1024 * 1024;

/** Bytes per file when the page sets no `max-file-size`. */
export const DEFAULT_MAX_FILE_BYTES = 25 * MEGABYTE;
/** `max-file-size` cannot go above this. */
export const MAX_FILE_BYTES_LIMIT = 100 * MEGABYTE;
/** All files of one drop together. */
export const MAX_TOTAL_BYTES = 250 * MEGABYTE;
/** Pixels per image. Decoded RGBA takes 4 bytes per pixel, and the engine holds a copy or two. */
export const MAX_IMAGE_PIXELS = 50_000_000;
/** Files a pipeline may write for one drop, as with a pipeline that writes several sizes. */
export const MAX_OUTPUT_FILES = 500;
/** Bytes of the files a pipeline writes for one drop. */
export const MAX_OUTPUT_BYTES = 500 * MEGABYTE;

/** A pipeline file fetched from `pipeline` or written inline. Pipeline links unpack to this much. */
export const MAX_PIPELINE_BYTES = 2 * MEGABYTE;
/** How long fetching a pipeline file may take. */
export const PIPELINE_FETCH_TIMEOUT_MS = 15_000;

/** The `accept` value when the page sets none: every format the engine reads. */
export const DEFAULT_ACCEPT =
  "image/jpeg,image/png,image/webp,image/avif,image/jxl,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.jxl,.qoi,.heic,.heif";

/** Media types of the files a pipeline writes, by extension. */
export const OUTPUT_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  jxl: "image/jxl",
  qoi: "image/qoi",
  heic: "image/heic",
  ico: "image/x-icon",
  pdf: "application/pdf",
  json: "application/json",
  txt: "text/plain",
};

export const FALLBACK_MIME_TYPE = "application/octet-stream";

/** Why a pipeline or files were refused, or could not be processed. */
export const ERROR_CODES = [
  "pipeline_missing",
  "pipeline_unavailable",
  "pipeline_too_large",
  "pipeline_invalid",
  "disabled",
  "no_files",
  "too_many_files",
  "file_too_large",
  "total_too_large",
  "file_type",
  "image_too_large",
  "file_unreadable",
  "too_many_outputs",
  "no_output",
  "processing_failed",
  "engine_unavailable",
  "cancelled",
] as const;
