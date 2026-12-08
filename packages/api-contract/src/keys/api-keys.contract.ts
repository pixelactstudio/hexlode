import { API_VERSION_PREFIX } from "../constants";
import { defineContractRoute } from "../lib/contract-route";
import { OPENAPI_TAG_NAMES, SESSION_SECURITY } from "../lib/openapi-tags";
import { errorResponses, jsonBody, jsonContent } from "../lib/responses";
import { ApiKeyListSchema, CreatedApiKeySchema, RevokedApiKeySchema } from "./api-keys.responses";
import { ApiKeyParamsSchema, CreateApiKeyBodySchema } from "./api-keys.validators";

export const API_KEYS_BASE_PATH = `${API_VERSION_PREFIX}/keys`;

const tags = [OPENAPI_TAG_NAMES.apiKeys];

export const apiKeysListRoute = defineContractRoute(API_KEYS_BASE_PATH, {
  method: "get",
  path: "/",
  tags,
  security: SESSION_SECURITY,
  summary: "List API keys",
  description: "Lists the caller's API keys. Keys manage nothing about themselves: this needs a signed-in session.",
  operationId: "apiKeysList",
  responses: {
    200: jsonContent(ApiKeyListSchema, "The caller's API keys"),
    ...errorResponses(401, 403),
  },
});

export const apiKeysCreateRoute = defineContractRoute(API_KEYS_BASE_PATH, {
  method: "post",
  path: "/",
  tags,
  security: SESSION_SECURITY,
  summary: "Create an API key",
  description: "Creates an API key and returns it once. The API keeps only its hash.",
  operationId: "apiKeysCreate",
  request: { body: jsonBody(CreateApiKeyBodySchema) },
  responses: {
    201: jsonContent(CreatedApiKeySchema, "The new key, shown this once"),
    ...errorResponses(400, 401, 403, 409),
  },
});

export const apiKeysRevokeRoute = defineContractRoute(API_KEYS_BASE_PATH, {
  method: "delete",
  path: "/{keyId}",
  tags,
  security: SESSION_SECURITY,
  summary: "Revoke an API key",
  description: "Deletes one of the caller's API keys. Requests signed with it fail from then on.",
  operationId: "apiKeysRevoke",
  request: { params: ApiKeyParamsSchema },
  responses: {
    200: jsonContent(RevokedApiKeySchema, "The key is revoked"),
    ...errorResponses(400, 401, 403, 404),
  },
});
