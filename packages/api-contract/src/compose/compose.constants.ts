/** Limits of Say it, shared by the API and the Studio's Describe box. The API enforces them. */

/** The description of the job, in characters after trimming. */
export const COMPOSE_PROMPT_MAX_LENGTH = 2000;
/** The current pipeline sent along to be changed, as serialized JSON. */
export const COMPOSE_PIPELINE_MAX_BYTES = 64 * 1024;
/** Nodes in the pipeline sent along and in the pipeline composed. */
export const COMPOSE_PIPELINE_MAX_NODES = 60;
/** The sentence or two that says what the composed pipeline does or what changed. */
export const COMPOSE_SUMMARY_MAX_LENGTH = 500;
