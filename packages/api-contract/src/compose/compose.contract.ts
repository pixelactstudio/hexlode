import { API_VERSION_PREFIX } from "../constants";
import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES, SESSION_OR_KEY_SECURITY } from "../lib/openapi-tags";
import { errorResponses, jsonBody, jsonContent } from "../lib/responses";
import { ComposeResponseSchema } from "./compose.responses";
import { ComposeBodySchema } from "./compose.validators";

export const COMPOSE_BASE_PATH = `${API_VERSION_PREFIX}/compose`;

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

export const composePipelineRoute = defineContractRoute(COMPOSE_BASE_PATH, {
  method: "post",
  path: "/",
  tags: [OPENAPI_TAG_NAMES.compose],
  security: SESSION_OR_KEY_SECURITY,
  summary: "Compose a pipeline from a description",
  description: [
    "Turns a description of an image job into a pipeline, or changes the pipeline sent along as the description says.",
    "Claude composes it from the built-in nodes; the API checks it with the format's parser before answering.",
    "Each call counts against the caller's daily compose prompts.",
    "Answers 404 when the server has no Anthropic API key configured.",
  ].join(" "),
  operationId: "composePipeline",
  request: { body: jsonBody(ComposeBodySchema) },
  responses: {
    200: jsonContent(ComposeResponseSchema, "The composed pipeline and what it does or what changed"),
    ...errorResponses(400, 401, 404, 413, 503),
  },
});
