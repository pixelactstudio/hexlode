import { z } from "@hono/zod-openapi";

import { API_VERSION_PREFIX, HUB_NODE_STORED_BYTES_PER_OWNER, HUB_NODE_UPLOADS_PER_USER_PER_DAY } from "../constants";
import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES, SESSION_OR_KEY_SECURITY } from "../lib/openapi-tags";
import { errorResponses, jsonContent } from "../lib/responses";
import { HubNodePageSchema, HubNodeSchema } from "./hub-nodes.responses";
import { HubNodeListQuerySchema, HubNodeParamsSchema, UploadHubNodeFormSchema } from "./hub-nodes.validators";

export const HUB_NODES_BASE_PATH = `${API_VERSION_PREFIX}/hub/nodes`;

const tags = [OPENAPI_TAG_NAMES.hubNodes];
const MIB = 1024 * 1024;

export const hubNodesListRoute = defineContractRoute(HUB_NODES_BASE_PATH, {
  method: "get",
  path: "/",
  tags,
  summary: "List custom nodes",
  description:
    "Lists published custom nodes, newest first, without archived ones. Search names with `q` and page with `cursor`. With `scope=mine` it lists the caller's own nodes, archived ones included, and needs a session or an API key.",
  operationId: "hubNodesList",
  request: { query: HubNodeListQuerySchema },
  responses: {
    200: jsonContent(HubNodePageSchema, "A page of custom nodes"),
    ...errorResponses(400, 401),
  },
});

export const hubNodesGetRoute = defineContractRoute(HUB_NODES_BASE_PATH, {
  method: "get",
  path: "/{sha256}",
  tags,
  summary: "Get a custom node",
  description:
    "Returns a custom node's manifest and metadata, without its module. Archived nodes are returned too, with `archivedAt` set, so pipelines that use them still open.",
  operationId: "hubNodesGet",
  request: { params: HubNodeParamsSchema },
  responses: {
    200: jsonContent(HubNodeSchema, "The custom node"),
    ...errorResponses(400, 404),
  },
});

export const hubNodesUploadRoute = defineContractRoute(HUB_NODES_BASE_PATH, {
  method: "post",
  path: "/",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Publish a custom node",
  description: [
    "Uploads a WebAssembly module of at most 4 MB. The API checks it against custom node ABI version 1 and stores the manifest the module reports;",
    "a module that fails a check answers 400 with `INVALID_MODULE` and the check's code in `details.code`.",
    "The module is addressed by its SHA-256; uploading the same bytes twice answers 409.",
    "Its memory must declare a maximum of at most 512 MB.",
    `Each user uploads at most ${HUB_NODE_UPLOADS_PER_USER_PER_DAY} modules a day (429 \`NODE_QUOTA_EXCEEDED\`)`,
    `and keeps at most ${HUB_NODE_STORED_BYTES_PER_OWNER / MIB} MB of modules (413 \`NODE_STORAGE_FULL\`).`,
    "While the server checks too many modules at once it answers 503 `NODE_CHECKS_BUSY` with `Retry-After`.",
  ].join(" "),
  operationId: "hubNodesUpload",
  request: {
    body: { content: { "multipart/form-data": { schema: UploadHubNodeFormSchema } }, required: true },
  },
  responses: {
    201: jsonContent(HubNodeSchema, "The published custom node"),
    ...errorResponses(400, 401, 409, 413, 503),
  },
});

export const hubNodesArchiveRoute = defineContractRoute(HUB_NODES_BASE_PATH, {
  method: "post",
  path: "/{sha256}/archive",
  tags,
  security: SESSION_OR_KEY_SECURITY,
  summary: "Archive a custom node",
  description:
    "Takes a custom node the caller published out of the list. Its metadata and module stay readable by hash, and pipelines may still list it, so pipelines that use it keep working. Archiving twice answers 409.",
  operationId: "hubNodesArchive",
  request: { params: HubNodeParamsSchema },
  responses: {
    200: jsonContent(HubNodeSchema, "The archived custom node"),
    ...errorResponses(400, 401, 403, 404, 409),
  },
});

export const hubNodesDownloadRoute = defineContractRoute(HUB_NODES_BASE_PATH, {
  method: "get",
  path: "/{sha256}/module",
  tags,
  summary: "Download a custom node's module",
  description:
    "Returns the WebAssembly module, archived or not, so pipelines that use it keep working. Its address is its hash, so responses are cacheable forever; check the hash after download.",
  operationId: "hubNodesDownload",
  request: { params: HubNodeParamsSchema },
  responses: {
    200: {
      description: "The WebAssembly module",
      headers: z.object({
        "cache-control": z.string().openapi({ example: "public, max-age=31536000, immutable" }),
        etag: z.string(),
      }),
      content: { "application/wasm": { schema: z.string().openapi({ type: "string", format: "binary" }) } },
    },
    304: { description: "The cached copy is current" },
    ...errorResponses(400, 404),
  },
});
