import { PIPELINE_FILE_MAX_BYTES } from "../constants";

/**
 * Limits of server runs (ADR 0024). The API enforces them and the native binding checks them again;
 * clients use them to fail early.
 */

/** Images one run takes. */
export const RUN_MAX_FILES = 20;
/** The largest image, in bytes. */
export const RUN_FILE_MAX_BYTES = 25 * 1024 * 1024;
/** The images of one run together, in bytes. */
export const RUN_TOTAL_MAX_BYTES = 100 * 1024 * 1024;
/** The most pixels of one image: about 7071 by 7071. */
export const RUN_MAX_PIXELS = 50_000_000;
/** A run stops with an error once it has taken this long. */
export const RUN_TIMEOUT_MS = 60_000;
/** Runs one user may start per hour, across their session and API keys. */
export const RUNS_PER_CALLER_PER_HOUR = 60;
/** The longest image name, in bytes. */
export const RUN_FILE_NAME_MAX_BYTES = 255;
/** The whole multipart body: the images, the pipeline file and room for the multipart framing. */
export const RUN_BODY_MAX_BYTES = RUN_TOTAL_MAX_BYTES + PIPELINE_FILE_MAX_BYTES + 1024 * 1024;

/** Where the zip a run answers with keeps the delivered files, and the name of its report. */
export const RUN_OUTPUTS_FOLDER = "outputs";
export const RUN_REPORT_FILE_NAME = "report.json";

/** The error codes server runs add to the shared ones, for clients that react to each. */
export const RUN_ERROR_CODES = {
  /** 400: the pipeline uses node types the native engine does not run; `details.nodeTypes` lists them. */
  unsupportedNodes: "UNSUPPORTED_NODES",
  /**
   * 400: the pipeline uses custom nodes the Hub does not hold; `details.customNodes` lists each one's
   * `id` and `sha256`. Archived nodes still run.
   */
  customNodeNotFound: "CUSTOM_NODE_NOT_FOUND",
  /** 400: a custom node's module was refused when it loaded; `details.code` gives the host's code. */
  invalidCustomNode: "INVALID_CUSTOM_NODE",
  /** 429: the caller already has a run in progress. */
  runInProgress: "RUN_IN_PROGRESS",
  /** 503: every run slot is taken; `Retry-After` says when to try again. */
  busy: "RUNS_BUSY",
  /** 503: the native engine is not available on this server. */
  unavailable: "RUNS_UNAVAILABLE",
  /** 503: the run took longer than its time limit. */
  timedOut: "RUN_TIMED_OUT",
} as const;
