import { API_VERSION_PREFIX } from "../constants";
import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES, SESSION_OR_KEY_SECURITY } from "../lib/openapi-tags";
import { errorResponses, jsonBody, jsonContent } from "../lib/responses";
import {
  HubPipelinePageSchema,
  HubPipelineSchema,
  HubPipelineStarSchema,
} from "./hub-pipelines.responses";
import {
  CreateHubPipelineBodySchema,
  ForkHubPipelineBodySchema,
  HubPipelineListQuerySchema,
  HubPipelineSlugParamsSchema,
  UpdateHubPipelineBodySchema,
} from "./hub-pipelines.validators";

export const HUB_PIPELINES_BASE_PATH = `${API_VERSION_PREFIX}/hub/pipelines`;

const tags = [OPENAPI_TAG_NAMES.hubPipelines];

export const hubPipelinesListRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "get",
  path: "/",
  tags,
  summary: "List and search pipelines",
  description:
    "Lists public pipelines, or with `scope=mine` the caller's own. Search with `q`, sort by stars or by date, and page with `cursor`.",
  operationId: "hubPipelinesList",
  request: { query: HubPipelineListQuerySchema },
  responses: {
    200: jsonContent(HubPipelinePageSchema, "A page of pipelines"),
    ...errorResponses(400, 401),
  },
});

export const hubPipelinesGetRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "get",
  path: "/{slug}",
  tags,
  summary: "Get a pipeline",
  description: "Returns a public or unlisted pipeline by its slug. Archived pipelines answer 404 to all but their owner.",
  operationId: "hubPipelinesGet",
  request: { params: HubPipelineSlugParamsSchema },
  responses: {
    200: jsonContent(HubPipelineSchema, "The pipeline"),
    ...errorResponses(400, 404),
  },
});

export const hubPipelinesCreateRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "post",
  path: "/",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Publish a pipeline",
  description:
    "Publishes a `.hexlode` pipeline file to the Hub under the caller's name. The API migrates the file to the current version and checks it with the format's own parser: known node types or listed custom nodes, valid settings, connections between real ports, no loops and tool pins that name real settings. Each custom node in `requires` must be published to the Hub. A file that fails these checks answers 400 with code `INVALID_PIPELINE` and the reason in `details.reason`, or `UNKNOWN_CUSTOM_NODE`. The stored file is returned as the Hub keeps it.",
  operationId: "hubPipelinesCreate",
  request: { body: jsonBody(CreateHubPipelineBodySchema) },
  responses: {
    201: jsonContent(HubPipelineSchema, "The published pipeline"),
    ...errorResponses(400, 401, 413),
  },
});

export const hubPipelinesUpdateRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "patch",
  path: "/{slug}",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Update a pipeline",
  description:
    "Changes the title, description, visibility or file of a pipeline the caller owns. A new file is checked and migrated as on publish.",
  operationId: "hubPipelinesUpdate",
  request: { params: HubPipelineSlugParamsSchema, body: jsonBody(UpdateHubPipelineBodySchema) },
  responses: {
    200: jsonContent(HubPipelineSchema, "The updated pipeline"),
    ...errorResponses(400, 401, 403, 404, 413),
  },
});

export const hubPipelinesArchiveRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "post",
  path: "/{slug}/archive",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Archive a pipeline",
  description:
    "Takes a pipeline the caller owns out of the Hub. Its link stops working for everyone else; forks of it stay.",
  operationId: "hubPipelinesArchive",
  request: { params: HubPipelineSlugParamsSchema },
  responses: {
    200: jsonContent(HubPipelineSchema, "The archived pipeline"),
    ...errorResponses(400, 401, 403, 404, 409),
  },
});

export const hubPipelinesStarRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "put",
  path: "/{slug}/star",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Star a pipeline",
  operationId: "hubPipelinesStar",
  request: { params: HubPipelineSlugParamsSchema },
  responses: {
    200: jsonContent(HubPipelineStarSchema, "The pipeline is starred"),
    ...errorResponses(400, 401, 404, 409),
  },
});

export const hubPipelinesUnstarRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "delete",
  path: "/{slug}/star",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Unstar a pipeline",
  operationId: "hubPipelinesUnstar",
  request: { params: HubPipelineSlugParamsSchema },
  responses: {
    200: jsonContent(HubPipelineStarSchema, "The star is removed"),
    ...errorResponses(400, 401, 404, 409),
  },
});

export const hubPipelinesForkRoute = defineContractRoute(HUB_PIPELINES_BASE_PATH, {
  method: "post",
  path: "/{slug}/fork",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Fork a pipeline",
  description: "Copies a readable pipeline into a new one the caller owns. A fork is unlisted unless asked otherwise.",
  operationId: "hubPipelinesFork",
  request: { params: HubPipelineSlugParamsSchema, body: jsonBody(ForkHubPipelineBodySchema) },
  responses: {
    201: jsonContent(HubPipelineSchema, "The fork"),
    ...errorResponses(400, 401, 404),
  },
});
