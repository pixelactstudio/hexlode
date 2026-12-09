import { createTestAuth, seedUser, sessionCookieFor } from "@hexlode/auth/testing";
import { relationalDb } from "@hexlode/database/client";

import type { AppOptions } from "../app";
import { createApp } from "../app";
import { silentLogger } from "../lib/logger";

/** The address integration requests come from, as Bun would report it. */
export const TEST_CLIENT_ADDRESS = "203.0.113.10";
export const API_ORIGIN = "http://localhost:8787";
export const WEB_ORIGIN = "http://localhost:3000";

export const testAuth = createTestAuth(relationalDb);

export function createTestApp(options: AppOptions = {}) {
  return createApp({ logger: silentLogger, logRequests: false, ...options });
}

export type TestApp = ReturnType<typeof createTestApp>;

/** What a request can carry as its body, under the runtime's own `fetch` types. */
export type RequestBody = NonNullable<RequestInit["body"]>;

export interface CallOptions {
  method?: string;
  cookie?: string;
  apiKey?: string;
  json?: unknown;
  body?: RequestBody;
  headers?: Record<string, string>;
  clientAddress?: string;
  /** Sends the body without a `Content-Length`, as a client streaming it in chunks would. */
  omitContentLength?: boolean;
}

/**
 * The body as bytes, with the `Content-Length` and `Content-Type` a client sends along. A request
 * built in a test has no length until it is sent, and a client sends one with every body it knows
 * the size of.
 */
async function encodeBody(body: RequestBody, headers: Headers): Promise<ArrayBuffer> {
  const encoded = new Request(API_ORIGIN, { method: "POST", body });
  const bytes = await encoded.arrayBuffer();
  const contentType = encoded.headers.get("content-type");
  if (contentType && !headers.has("content-type")) headers.set("content-type", contentType);
  headers.set("content-length", String(bytes.byteLength));
  return bytes;
}

/** Sends a request through the whole app, middleware included, as Bun would hand it over. */
export async function call(app: TestApp, path: string, options: CallOptions = {}) {
  const headers = new Headers(options.headers);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.apiKey) headers.set("authorization", `Bearer ${options.apiKey}`);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.json);
  }
  if (body !== undefined && !options.omitContentLength) body = await encodeBody(body, headers);
  return app.request(
    `${API_ORIGIN}${path}`,
    { method: options.method ?? "GET", headers, ...(body !== undefined ? { body } : {}) },
    { clientAddress: options.clientAddress ?? TEST_CLIENT_ADDRESS },
  );
}

export interface TestPerson {
  id: string;
  name: string;
  cookie: string;
}

/** A new user with a signed-in session. Each test makes its own, so tests never share records. */
export async function signedInPerson(name = "Test Person"): Promise<TestPerson> {
  const created = await seedUser(testAuth, { name });
  return { id: created.id, name: created.name, cookie: await sessionCookieFor(testAuth, created.id) };
}

/** An API key for the person, created through the API the way the web app does. */
export async function apiKeyFor(app: TestApp, person: TestPerson, name = "Test key"): Promise<string> {
  const response = await call(app, "/v1/keys", { method: "POST", cookie: person.cookie, json: { name } });
  if (response.status !== 201) throw new Error(`creating an API key answered ${response.status}`);
  const body = (await response.json()) as { plaintext: string };
  return body.plaintext;
}

export async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

/** A `.hexlode` file as the Studio writes it: Files, Resize and Output in a line. */
export function pipelineFile(overrides: Record<string, unknown> = {}) {
  return {
    format: "hexlode-pipeline",
    version: 2,
    name: "Shrink for the web",
    pipeline: {
      nodes: [
        { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
        { id: "resize", type: "resize", settings: { mode: "width", width: 1200 }, position: { x: 240, y: 0 } },
        { id: "output", type: "output", settings: { destination: "zip" }, position: { x: 480, y: 0 } },
      ],
      connections: [
        { id: "c1", source: "files", sourcePort: "out", target: "resize" },
        { id: "c2", source: "resize", sourcePort: "out", target: "output" },
      ],
    },
    ...overrides,
  };
}

export const ERROR_KEYS = ["error"] as const;
export const ERROR_BODY_KEYS = ["code", "message"] as const;
export const AUTHOR_KEYS = ["id", "name"] as const;
export const PIPELINE_SUMMARY_KEYS = [
  "id",
  "slug",
  "title",
  "description",
  "visibility",
  "isTool",
  "nodeCount",
  "starCount",
  "owner",
  "forkedFrom",
  "createdAt",
  "updatedAt",
] as const;
export const PIPELINE_KEYS = [...PIPELINE_SUMMARY_KEYS, "pipeline", "starredByMe", "archivedAt"] as const;
export const NODE_KEYS = [
  "sha256",
  "name",
  "version",
  "description",
  "manifest",
  "manifestVerified",
  "sizeBytes",
  "owner",
  "createdAt",
  "archivedAt",
] as const;
export const API_KEY_KEYS = ["id", "name", "start", "createdAt", "expiresAt", "lastUsedAt"] as const;
