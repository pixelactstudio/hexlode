/** Limits and error codes of Say it, shared by the API and the Studio's Describe box. The API enforces the limits. */

/** The description of the job, in characters after trimming. */
export const COMPOSE_PROMPT_MAX_LENGTH = 2000;
/** The current pipeline sent along to be changed, as serialized JSON. */
export const COMPOSE_PIPELINE_MAX_BYTES = 64 * 1024;
/** Nodes in the pipeline sent along and in the pipeline composed. */
export const COMPOSE_PIPELINE_MAX_NODES = 60;
/** The sentence or two that says what the composed pipeline does or what changed. */
export const COMPOSE_SUMMARY_MAX_LENGTH = 500;

/** The error codes this route adds to the shared ones, for clients that react to each. */
export const COMPOSE_ERROR_CODES = {
  /** 400: the pipeline sent along does not open with the format's parser. */
  invalidPipeline: "INVALID_PIPELINE",
  /** 400: the pipeline sent along uses custom nodes, which composing does not handle. */
  customNodes: "CUSTOM_NODES_UNSUPPORTED",
  /** 429: the caller has used today's compose prompts; `Retry-After` says when the next day starts. */
  quotaExceeded: "COMPOSE_QUOTA_EXCEEDED",
  /** 503: the model's answers did not make a valid pipeline, or it declined the description. */
  failed: "COMPOSE_FAILED",
  /** 503: the model could not be reached in time. */
  unavailable: "COMPOSE_UNAVAILABLE",
} as const;
