import type { z } from "zod";

import {
  API_VERSION_PREFIX,
  ApiKeyListSchema,
  ComposeResponseSchema,
  CreatedApiKeySchema,
  HubNodePageSchema,
  HubNodeSchema,
  HubPipelinePageSchema,
  HubPipelineSchema,
  HubPipelineStarSchema,
  RevokedApiKeySchema,
  type CreateApiKeyBody,
  type CreateHubPipelineBody,
  type ForkHubPipelineBody,
  type HubNodeListQuery,
  type HubPipelineListQuery,
} from "@hexlode/api-contract/client";
import { AUTH_BASE_PATH } from "@hexlode/auth/constants";
import { type NamedPipeline, pipelineFileData } from "@hexlode/format";

import {
  API_MAX_RESPONSE_CHARACTERS,
  API_TIMEOUT_MS,
  COMPOSE_TIMEOUT_MS,
  SESSION_PATH,
} from "#/features/api/constants";
import {
  abortedError,
  errorFromResponse,
  invalidRequestError,
  invalidResponseError,
  networkError,
  timeoutError,
} from "#/features/api/errors";
import type { ApiClientOptions, ApiRequestOptions, SignedInUser } from "#/features/api/types";
import { sessionResponseSchema } from "#/features/api/validators";

const HUB_PIPELINES_PATH = `${API_VERSION_PREFIX}/hub/pipelines`;
const HUB_NODES_PATH = `${API_VERSION_PREFIX}/hub/nodes`;
const API_KEYS_PATH = `${API_VERSION_PREFIX}/keys`;
const COMPOSE_PATH = `${API_VERSION_PREFIX}/compose`;

/** What to compose: a description, and the pipeline to change when there is one. */
interface ComposeInput {
  prompt: string;
  /** The pipeline open in the Studio, sent as its `.hexlode` file. Leave it out for a new one. */
  pipeline?: NamedPipeline;
}

/** The list query the client sends; the API fills in the defaults. */
export type HubListQuery = Partial<Pick<HubPipelineListQuery, "q" | "sort" | "cursor" | "limit">>;

/** The custom node list query the client sends; the API fills in the defaults. */
export type HubNodeQuery = Partial<Pick<HubNodeListQuery, "q" | "scope" | "cursor" | "limit">>;

/** The Hub path of the pipeline with `slug`. */
function pipelinePath(slug: string) {
  return `${HUB_PIPELINES_PATH}/${encodeURIComponent(slug)}`;
}

/** The Hub path of the custom node with `sha256`. */
function nodePath(sha256: string) {
  return `${HUB_NODES_PATH}/${encodeURIComponent(sha256)}`;
}

function urlOf(baseUrl: string, path: string, query: ApiRequestOptions["query"] = {}) {
  const url = new URL(path, baseUrl);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

/**
 * The API client: every call carries the session cookie, only ever to the API's origin, gives up after a timeout or when its
 * signal aborts, and parses the answer with the contract's response schema. Failures throw an
 * ApiError: the API's own error envelope when it answered, or a client code when it did not.
 */
export function createApiClient({
  baseUrl,
  fetch: fetchImpl = globalThis.fetch.bind(globalThis),
  timeoutMs = API_TIMEOUT_MS,
}: ApiClientOptions) {
  const apiOrigin = new URL(baseUrl).origin;

  async function request<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    options: ApiRequestOptions = {},
  ): Promise<z.output<Schema>> {
    const { method = "GET", query, body, form, signal } = options;
    const url = urlOf(baseUrl, path, query);
    // The session cookie goes to the API and nowhere else, whatever path a caller passes.
    if (url.origin !== apiOrigin) throw invalidRequestError();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs ?? timeoutMs);
    const forwardAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", forwardAbort, { once: true });

    let status: number;
    let ok: boolean;
    let text: string;
    let retryAfter: string | null;
    try {
      const response = await fetchImpl(url, {
        method,
        credentials: "include",
        // A form sets its own content type, with the boundary between its parts.
        headers:
          body === undefined
            ? { accept: "application/json" }
            : { accept: "application/json", "content-type": "application/json" },
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: controller.signal,
      });
      status = response.status;
      ok = response.ok;
      retryAfter = response.headers.get("retry-after");
      text = await response.text();
    } catch {
      if (timedOut) throw timeoutError();
      if (signal?.aborted) throw abortedError();
      throw networkError();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forwardAbort);
    }

    if (text.length > API_MAX_RESPONSE_CHARACTERS) throw invalidResponseError();
    if (!ok) throw errorFromResponse(status, text, retryAfter);
    let json: unknown;
    try {
      json = text === "" ? null : JSON.parse(text);
    } catch {
      throw invalidResponseError();
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw invalidResponseError();
    return parsed.data;
  }

  return {
    baseUrl,
    request,
    /** The person signed in, or null. */
    async session(signal?: AbortSignal): Promise<SignedInUser | null> {
      const session = await request(`${AUTH_BASE_PATH}${SESSION_PATH}`, sessionResponseSchema, {
        signal,
      });
      if (!session) return null;
      const { id, name, email, image } = session.user;
      return { id, name, email, image: image ?? null };
    },
    hub: {
      list: (query: HubListQuery, signal?: AbortSignal) =>
        request(HUB_PIPELINES_PATH, HubPipelinePageSchema, { query, signal }),
      get: (slug: string, options: Pick<ApiRequestOptions, "signal" | "timeoutMs"> = {}) =>
        request(pipelinePath(slug), HubPipelineSchema, options),
      publish: (body: CreateHubPipelineBody) =>
        request(HUB_PIPELINES_PATH, HubPipelineSchema, { method: "POST", body }),
      star: (slug: string) => request(`${pipelinePath(slug)}/star`, HubPipelineStarSchema, { method: "PUT" }),
      unstar: (slug: string) => request(`${pipelinePath(slug)}/star`, HubPipelineStarSchema, { method: "DELETE" }),
      fork: (slug: string, body: Partial<ForkHubPipelineBody> = {}) =>
        request(`${pipelinePath(slug)}/fork`, HubPipelineSchema, { method: "POST", body }),
      /** Custom nodes: WebAssembly modules addressed by their SHA-256. */
      nodes: {
        list: (query: HubNodeQuery, signal?: AbortSignal) =>
          request(HUB_NODES_PATH, HubNodePageSchema, { query, signal }),
        get: (sha256: string, signal?: AbortSignal) => request(nodePath(sha256), HubNodeSchema, { signal }),
        /** Publishes a module. The API checks it and reads its manifest from it. */
        upload: (module: Blob, options: Pick<ApiRequestOptions, "signal" | "timeoutMs"> = {}) => {
          const form = new FormData();
          form.append("module", module, module instanceof File ? module.name : "node.wasm");
          return request(HUB_NODES_PATH, HubNodeSchema, { method: "POST", form, ...options });
        },
        /**
         * Takes one of the caller's nodes out of the list. Pipelines that use it keep working: its
         * module stays readable by its hash.
         */
        archive: (sha256: string) => request(`${nodePath(sha256)}/archive`, HubNodeSchema, { method: "POST" }),
      },
    },
    /**
     * Composes a pipeline from a description with the API's Say it route, or changes the pipeline
     * sent along. Composing can take a couple of minutes, so it waits longer than other calls.
     */
    compose: ({ prompt, pipeline }: ComposeInput, signal?: AbortSignal) =>
      request(COMPOSE_PATH, ComposeResponseSchema, {
        method: "POST",
        body: {
          prompt: prompt.trim(),
          ...(pipeline === undefined ? {} : { pipeline: pipelineFileData(pipeline) }),
        },
        signal,
        timeoutMs: COMPOSE_TIMEOUT_MS,
      }),
    keys: {
      list: (signal?: AbortSignal) => request(API_KEYS_PATH, ApiKeyListSchema, { signal }),
      create: (body: CreateApiKeyBody) => request(API_KEYS_PATH, CreatedApiKeySchema, { method: "POST", body }),
      revoke: (keyId: string) =>
        request(`${API_KEYS_PATH}/${encodeURIComponent(keyId)}`, RevokedApiKeySchema, {
          method: "DELETE",
        }),
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
