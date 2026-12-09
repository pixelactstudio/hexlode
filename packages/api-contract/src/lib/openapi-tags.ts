export const OPENAPI_TAG_NAMES = {
  health: "Health",
  hubPipelines: "Hub pipelines",
  hubNodes: "Hub custom nodes",
  apiKeys: "API keys",
  compose: "Compose",
  runs: "Runs",
} as const;

export type OpenApiTagName = (typeof OPENAPI_TAG_NAMES)[keyof typeof OPENAPI_TAG_NAMES];

export const OPENAPI_TAGS: readonly { name: OpenApiTagName; description: string }[] = [
  { name: OPENAPI_TAG_NAMES.health, description: "Whether the API and its database answer." },
  {
    name: OPENAPI_TAG_NAMES.hubPipelines,
    description: "Publish, browse, search, star and fork pipelines in the Hub.",
  },
  {
    name: OPENAPI_TAG_NAMES.hubNodes,
    description: "Publish, archive and download custom nodes: WebAssembly modules addressed by their SHA-256.",
  },
  {
    name: OPENAPI_TAG_NAMES.apiKeys,
    description: "Create, list and revoke the API keys the CLI and the runs API sign in with.",
  },
  {
    name: OPENAPI_TAG_NAMES.compose,
    description: "Say it: describe a job in words and get a validated pipeline back, composed by Claude.",
  },
  {
    name: OPENAPI_TAG_NAMES.runs,
    description: "Run a pipeline on the server's native engine, when the server enables it.",
  },
];

/** An OpenAPI security requirement: each named scheme with the scopes it needs. */
type SecurityRequirement = Record<string, string[]>;

/** Security requirements: a session cookie from signing in, or an API key as a bearer token. */
export const SESSION_SECURITY: SecurityRequirement[] = [{ cookieAuth: [] }];
export const SESSION_OR_KEY_SECURITY: SecurityRequirement[] = [{ cookieAuth: [] }, { apiKeyAuth: [] }];
