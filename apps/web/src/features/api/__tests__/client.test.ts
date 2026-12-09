import { describe, expect, it, vi } from "vite-plus/test";

import { ApiKeyListSchema } from "@hexlode/api-contract/client";
import { PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION } from "@hexlode/format";

import { createApiClient } from "#/features/api/client";
import { ApiError, analyticsErrorCode, parseRetryAfter, toApiError } from "#/features/api/errors";
import { parseApiOrigin } from "#/features/api/validators";

const BASE_URL = "https://api.example.test";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function summary(slug: string) {
  return {
    id: "7d2f4c1a-6a4b-4c43-9f0e-3b1e2f9a8c11",
    slug,
    title: "Shrink for the web",
    description: "Resize and convert to WebP.",
    visibility: "public",
    isTool: false,
    nodeCount: 4,
    starCount: 3,
    owner: { id: "user-1", name: "Ada" },
    forkedFrom: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
  };
}

/** A fetch that records each request and answers with `answer`. */
function recordingFetch(answer: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return Promise.resolve().then(() => answer(request));
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

/**
 * Answers nothing until the request's signal aborts, then rejects as fetch does. The signal may have
 * aborted before this runs, since recordingFetch answers a microtask later, and fetch rejects at
 * once for an aborted signal.
 */
function neverAnswer(request: Request): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    if (request.signal.aborted) abort();
    else request.signal.addEventListener("abort", abort, { once: true });
  });
}

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (reason) {
    if (reason instanceof ApiError) return reason;
    throw reason;
  }
  throw new Error("Expected the call to fail");
}

describe("the API client", () => {
  it("lists Hub pipelines with credentials and the query, and parses the page", async () => {
    const { fetch, requests } = recordingFetch(() =>
      json({ items: [summary("shrink-x7k2p9")], nextCursor: "next-page" }),
    );
    const client = createApiClient({ baseUrl: BASE_URL, fetch });

    const page = await client.hub.list({ q: "shrink", sort: "stars", limit: 20 });

    expect(page.items.map((item) => item.slug)).toEqual(["shrink-x7k2p9"]);
    expect(page.nextCursor).toBe("next-page");
    const [request] = requests;
    expect(request?.method).toBe("GET");
    expect(request?.credentials).toBe("include");
    const url = new URL(request?.url ?? "");
    expect(url.origin + url.pathname).toBe(`${BASE_URL}/v1/hub/pipelines`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "shrink", sort: "stars", limit: "20" });
  });

  it("sends a JSON body on writes", async () => {
    const { fetch, requests } = recordingFetch(() => json({ id: "key-1", revoked: true }));
    const client = createApiClient({ baseUrl: BASE_URL, fetch });
    await client.keys.revoke("key-1");
    expect(requests[0]?.method).toBe("DELETE");
    expect(new URL(requests[0]?.url ?? "").pathname).toBe("/v1/keys/key-1");

    const created = recordingFetch(() =>
      json(
        {
          key: {
            id: "key-2",
            name: "CI",
            start: "hxl_a1B2c3",
            createdAt: "2026-12-01T10:00:00.000Z",
            expiresAt: null,
            lastUsedAt: null,
          },
          plaintext: "hxl_secret",
        },
        201,
      ),
    );
    const result = await createApiClient({ baseUrl: BASE_URL, fetch: created.fetch }).keys.create({
      name: "CI",
      expiresInDays: 30,
    });
    expect(result.plaintext).toBe("hxl_secret");
    const request = created.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("content-type")).toBe("application/json");
    expect(await request?.json()).toEqual({ name: "CI", expiresInDays: 30 });
  });

  it("maps the error envelope to an ApiError with its status, code, message and details", async () => {
    const { fetch } = recordingFetch(() =>
      json(
        {
          error: {
            code: "VALIDATION_FAILED",
            message: "Validation failed",
            details: { issues: [{ path: "title", code: "too_small", message: "Too short" }] },
          },
        },
        400,
      ),
    );
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.list({}));
    expect(error.status).toBe(400);
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.message).toBe("Validation failed");
    expect(error.details).toEqual({
      issues: [{ path: "title", code: "too_small", message: "Too short" }],
    });
    expect(analyticsErrorCode(error)).toBe("validation_failed");
  });

  it("names an error answer without the envelope by its status", async () => {
    const { fetch } = recordingFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.get("shrink-x7k2p9"));
    expect(error.status).toBe(502);
    expect(error.code).toBe("HTTP_502");
    expect(error.message).not.toContain("html");

    const unauthorized = recordingFetch(() => new Response("", { status: 401 }));
    const signedOut = await failure(createApiClient({ baseUrl: BASE_URL, fetch: unauthorized.fetch }).keys.list());
    expect(signedOut.isUnauthorized).toBe(true);
    expect(signedOut.message).toBe("Sign in to continue.");
  });

  it("refuses an answer that does not match the response schema", async () => {
    const { fetch } = recordingFetch(() =>
      json({ items: [{ ...summary("shrink-x7k2p9"), secret: "leak" }], nextCursor: null }),
    );
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.list({}));
    expect(error.code).toBe("INVALID_RESPONSE");
    expect(error.status).toBe(0);

    const broken = recordingFetch(() => new Response("{not json", { status: 200 }));
    expect((await failure(createApiClient({ baseUrl: BASE_URL, fetch: broken.fetch }).hub.list({}))).code).toBe(
      "INVALID_RESPONSE",
    );
  });

  it("reports a network failure, a timeout and an abort with their own codes", async () => {
    const offline = recordingFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    expect((await failure(createApiClient({ baseUrl: BASE_URL, fetch: offline.fetch }).hub.list({}))).code).toBe(
      "NETWORK_ERROR",
    );

    const hanging = recordingFetch(neverAnswer);
    const slow = createApiClient({ baseUrl: BASE_URL, fetch: hanging.fetch, timeoutMs: 20 });
    expect((await failure(slow.hub.list({}))).code).toBe("TIMEOUT");

    const controller = new AbortController();
    const pending = failure(
      createApiClient({ baseUrl: BASE_URL, fetch: hanging.fetch }).hub.list({}, controller.signal),
    );
    controller.abort();
    expect((await pending).code).toBe("ABORTED");
  });

  it("reads the session as the signed-in person, or null", async () => {
    const signedIn = recordingFetch(() =>
      json({
        session: { id: "s1", token: "never-shown" },
        user: { id: "user-1", name: "Ada", email: "ada@example.test", image: null, emailVerified: true },
      }),
    );
    const client = createApiClient({ baseUrl: BASE_URL, fetch: signedIn.fetch });
    expect(await client.session()).toEqual({
      id: "user-1",
      name: "Ada",
      email: "ada@example.test",
      image: null,
    });
    expect(new URL(signedIn.requests[0]?.url ?? "").pathname).toBe("/api/auth/get-session");
    expect(signedIn.requests[0]?.credentials).toBe("include");

    const signedOut = recordingFetch(() => json(null));
    expect(await createApiClient({ baseUrl: BASE_URL, fetch: signedOut.fetch }).session()).toBeNull();
  });
});

const COMPOSED_FILE = {
  format: PIPELINE_FILE_FORMAT,
  version: PIPELINE_FILE_VERSION,
  name: "Web photos",
  pipeline: {
    nodes: [
      { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
      { id: "resize", type: "resize", settings: { width: 1600 }, position: { x: 240, y: 0 } },
      { id: "output", type: "output", settings: {}, position: { x: 480, y: 0 } },
    ],
    connections: [
      { id: "files-out-resize", source: "files", sourcePort: "out", target: "resize" },
      { id: "resize-out-output", source: "resize", sourcePort: "out", target: "output" },
    ],
  },
};

const SHA = "a".repeat(64);

function hubNode(archivedAt: string | null = null) {
  return {
    sha256: SHA,
    name: "Soft glow",
    version: "1.0.0",
    description: "Blurs the highlights.",
    manifest: {
      name: "Soft glow",
      version: "1.0.0",
      description: "Blurs the highlights.",
      settings: { type: "object", properties: {} },
    },
    manifestVerified: true,
    sizeBytes: 1024,
    owner: { id: "user-1", name: "Ada" },
    createdAt: "2026-12-01T10:00:00.000Z",
    archivedAt,
  };
}

describe("the API client: custom nodes", () => {
  it("lists the caller's own custom nodes with scope=mine and credentials", async () => {
    const { fetch, requests } = recordingFetch(() => json({ items: [hubNode()], nextCursor: null }));
    const page = await createApiClient({ baseUrl: BASE_URL, fetch }).hub.nodes.list({ scope: "mine", limit: 50 });
    expect(page.items.map((node) => node.sha256)).toEqual([SHA]);
    const url = new URL(requests[0]?.url ?? "");
    expect(url.pathname).toBe("/v1/hub/nodes");
    expect(Object.fromEntries(url.searchParams)).toEqual({ scope: "mine", limit: "50" });
    expect(requests[0]?.credentials).toBe("include");
  });

  it("archives a custom node by its SHA-256 and returns it archived", async () => {
    const { fetch, requests } = recordingFetch(() => json(hubNode("2026-12-09T10:00:00.000Z")));
    const archived = await createApiClient({ baseUrl: BASE_URL, fetch }).hub.nodes.archive(SHA);
    expect(archived.archivedAt).toBe("2026-12-09T10:00:00.000Z");
    expect(requests[0]?.method).toBe("POST");
    expect(new URL(requests[0]?.url ?? "").pathname).toBe(`/v1/hub/nodes/${SHA}/archive`);
  });
});

describe("the API client: where credentials go", () => {
  it("refuses a path that leads away from the API's origin, before sending anything", async () => {
    const { fetch, requests } = recordingFetch(() => json({ items: [], nextCursor: null }));
    const client = createApiClient({ baseUrl: BASE_URL, fetch });
    for (const path of ["//evil.example/v1/keys", "https://evil.example/v1/keys", "http://api.example.test/v1/keys"]) {
      const error = await failure(client.request(path, ApiKeyListSchema));
      expect(error.code).toBe("INVALID_REQUEST");
    }
    expect(requests).toEqual([]);
  });

  it("keeps a slug that looks like a path under the API's own route", async () => {
    const { fetch, requests } = recordingFetch(() => new Response("", { status: 404 }));
    await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.get("../../keys"));
    const url = new URL(requests[0]?.url ?? "");
    expect(url.origin).toBe(BASE_URL);
    expect(url.pathname.startsWith("/v1/hub/pipelines/")).toBe(true);
  });
});

describe("the API client: error messages", () => {
  it("replaces an error message that carries markup with a sentence of its own", async () => {
    const { fetch } = recordingFetch(() =>
      json({ error: { code: "BAD_GATEWAY", message: '<img src=x onerror="alert(1)">Failed' } }, 502),
    );
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.list({}));
    expect(error.code).toBe("BAD_GATEWAY");
    expect(error.message).toBe("Something went wrong. Try again later.");
  });

  it("replaces an overlong error message", async () => {
    const { fetch } = recordingFetch(() => json({ error: { code: "CONFLICT", message: "x".repeat(2_000) } }, 409));
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.list({}));
    expect(error.message).toBe("That conflicts with something that already exists.");
  });

  it("keeps a plain message that compares numbers", async () => {
    const { fetch } = recordingFetch(() =>
      json({ error: { code: "VALIDATION_FAILED", message: "limit must be <= 50" } }, 400),
    );
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).hub.list({}));
    expect(error.message).toBe("limit must be <= 50");
  });
});

describe("the API client: compose", () => {
  it("posts the trimmed prompt and the current pipeline file, and parses the answer", async () => {
    const { fetch, requests } = recordingFetch(() =>
      json({ pipeline: COMPOSED_FILE, summary: "Resizes to 1600 pixels wide." }),
    );
    const client = createApiClient({ baseUrl: BASE_URL, fetch });

    const answer = await client.compose({
      prompt: "  make them 1600 wide  ",
      pipeline: {
        name: "Shop photos",
        pipeline: COMPOSED_FILE.pipeline,
        tool: { title: "Shop photos", pinned: [{ node: "resize", setting: "width" }] },
      },
    });

    expect(answer.summary).toBe("Resizes to 1600 pixels wide.");
    expect(answer.pipeline.name).toBe("Web photos");
    expect(answer.pipeline.pipeline.nodes.map((node) => node.type)).toEqual(["files", "resize", "output"]);
    const request = requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.credentials).toBe("include");
    expect(new URL(request?.url ?? "").pathname).toBe("/v1/compose");
    expect(await request?.json()).toEqual({
      prompt: "make them 1600 wide",
      pipeline: {
        format: PIPELINE_FILE_FORMAT,
        version: PIPELINE_FILE_VERSION,
        name: "Shop photos",
        pipeline: COMPOSED_FILE.pipeline,
        tool: { title: "Shop photos", pinned: [{ node: "resize", setting: "width" }] },
      },
    });
  });

  it("leaves the pipeline out when composing a new one", async () => {
    const { fetch, requests } = recordingFetch(() => json({ pipeline: COMPOSED_FILE, summary: "New." }));
    await createApiClient({ baseUrl: BASE_URL, fetch }).compose({ prompt: "shrink for the web" });
    expect(await requests[0]?.json()).toEqual({ prompt: "shrink for the web" });
  });

  it("refuses an answer whose pipeline is not a current pipeline file", async () => {
    const { fetch } = recordingFetch(() => json({ pipeline: { ...COMPOSED_FILE, version: 1 }, summary: "Old." }));
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).compose({ prompt: "x" }));
    expect(error.code).toBe("INVALID_RESPONSE");
  });

  it("maps a used-up quota to a 429 with the seconds from Retry-After", async () => {
    const { fetch } = recordingFetch(
      () =>
        new Response(
          JSON.stringify({
            error: { code: "COMPOSE_QUOTA_EXCEEDED", message: "You have used today's 20 compose prompts" },
          }),
          { status: 429, headers: { "content-type": "application/json", "retry-after": "5400" } },
        ),
    );
    const error = await failure(createApiClient({ baseUrl: BASE_URL, fetch }).compose({ prompt: "x" }));
    expect(error.status).toBe(429);
    expect(error.code).toBe("COMPOSE_QUOTA_EXCEEDED");
    expect(error.retryAfterSeconds).toBe(5400);
    expect(analyticsErrorCode(error)).toBe("compose_quota_exceeded");
  });

  it("maps an unavailable composer (503) and a server without one (404)", async () => {
    const unavailable = recordingFetch(() =>
      json(
        {
          error: {
            code: "COMPOSE_UNAVAILABLE",
            message: "Composing is unavailable right now. Try again in a few minutes.",
          },
        },
        503,
      ),
    );
    const down = await failure(
      createApiClient({ baseUrl: BASE_URL, fetch: unavailable.fetch }).compose({ prompt: "x" }),
    );
    expect(down.status).toBe(503);
    expect(down.code).toBe("COMPOSE_UNAVAILABLE");
    expect(down.message).toBe("Composing is unavailable right now. Try again in a few minutes.");
    expect(down.retryAfterSeconds).toBeNull();

    const missing = recordingFetch(() => json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404));
    const absent = await failure(createApiClient({ baseUrl: BASE_URL, fetch: missing.fetch }).compose({ prompt: "x" }));
    expect(absent.status).toBe(404);
    expect(absent.code).toBe("NOT_FOUND");
  });

  it("stops when its signal aborts", async () => {
    const hanging = recordingFetch(neverAnswer);
    const controller = new AbortController();
    const pending = failure(
      createApiClient({ baseUrl: BASE_URL, fetch: hanging.fetch }).compose({ prompt: "x" }, controller.signal),
    );
    controller.abort();
    expect((await pending).code).toBe("ABORTED");
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds or an HTTP date, and null for anything else", () => {
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(parseRetryAfter("120", now)).toBe(120);
    expect(parseRetryAfter("Wed, 09 Dec 2026 11:00:00 GMT", now)).toBe(3600);
    expect(parseRetryAfter("Wed, 09 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });
});

describe("errors", () => {
  it("turns anything thrown into an ApiError", () => {
    expect(toApiError(new Error("Boom")).message).toBe("Boom");
    expect(toApiError("nope").code).toBe("UNKNOWN");
    expect(analyticsErrorCode(new ApiError({ status: 0, code: "Weird-Code!", message: "x" }))).toBe("weird_code_");
  });
});

describe("parseApiOrigin", () => {
  it("accepts an http or https origin only", () => {
    expect(parseApiOrigin("https://api.hexlode.app")).toBe("https://api.hexlode.app");
    expect(parseApiOrigin(" http://localhost:8787 ")).toBe("http://localhost:8787");
    expect(parseApiOrigin("https://api.hexlode.app/")).toBeUndefined();
    expect(parseApiOrigin("https://api.hexlode.app/v1")).toBeUndefined();
    expect(parseApiOrigin("javascript:alert(1)")).toBeUndefined();
    expect(parseApiOrigin(undefined)).toBeUndefined();
  });
});
