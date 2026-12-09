import { z } from "@hono/zod-openapi";

import { API_VERSION_PREFIX } from "../constants";
import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES, SESSION_OR_KEY_SECURITY } from "../lib/openapi-tags";
import { errorResponses } from "../lib/responses";
import {
  RUN_FILE_MAX_BYTES,
  RUN_MAX_FILES,
  RUN_MAX_PIXELS,
  RUN_OUTPUTS_FOLDER,
  RUN_REPORT_FILE_NAME,
  RUN_TIMEOUT_MS,
  RUN_TOTAL_MAX_BYTES,
  RUNS_PER_CALLER_PER_HOUR,
} from "./runs.constants";
import { RunFormSchema } from "./runs.validators";

export const RUNS_BASE_PATH = `${API_VERSION_PREFIX}/runs`;

const MIB = 1024 * 1024;

export const runsCreateRoute = defineContractRoute(RUNS_BASE_PATH, {
  method: "post",
  path: "/",
  tags: [OPENAPI_TAG_NAMES.runs],
  security: SESSION_OR_KEY_SECURITY,
  summary: "Run a pipeline on the server",
  description: [
    "Runs a `.hexlode` pipeline over up to",
    `${RUN_MAX_FILES} images of at most ${RUN_FILE_MAX_BYTES / MIB} MB each`,
    `(${RUN_TOTAL_MAX_BYTES / MIB} MB together, ${RUN_MAX_PIXELS} pixels per image)`,
    "with the native engine, and answers a zip of the delivered files in",
    `\`${RUN_OUTPUTS_FOLDER}/\` with a \`${RUN_REPORT_FILE_NAME}\`.`,
    `A run stops after ${RUN_TIMEOUT_MS / 1000} seconds, and each user may start ${RUNS_PER_CALLER_PER_HOUR} runs an hour`,
    "and have one in progress, across their session and API keys.",
    "The body must state its `Content-Length` (411 otherwise).",
    "Pipelines with nodes the native engine does not run answer 400 with the list.",
    "Custom nodes run from their modules in the Hub, archived ones included; a pipeline whose custom nodes",
    "the Hub does not hold answers 400 `CUSTOM_NODE_NOT_FOUND`, and a module the engine refuses answers 400",
    "`INVALID_CUSTOM_NODE` with the host's code in `details.code`.",
    "The route answers 404 unless the server enables runs, and 503 with `Retry-After` while it is busy.",
  ].join(" "),
  operationId: "runsCreate",
  request: {
    body: { content: { "multipart/form-data": { schema: RunFormSchema } }, required: true },
  },
  responses: {
    200: {
      description: `A zip of the delivered files and \`${RUN_REPORT_FILE_NAME}\``,
      content: { "application/zip": { schema: z.string().openapi({ type: "string", format: "binary" }) } },
    },
    ...errorResponses(400, 401, 404, 411, 413, 503),
  },
});
