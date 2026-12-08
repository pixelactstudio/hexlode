import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";
import { assertNoSensitiveFields, expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp, TestPerson } from "../../../__tests__/harness";
import { apiKeyFor, AUTHOR_KEYS, call, createTestApp, NODE_KEYS, readJson, signedInPerson } from "../../../__tests__/harness";

let app: TestApp;

beforeAll(() => {
  app = createTestApp();
});

const WASM_HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

/** A valid empty module with a custom section named `label`, so each test uploads different bytes. */
function wasmModule(label = crypto.randomUUID()): Uint8Array<ArrayBuffer> {
  const name = new TextEncoder().encode(label);
  return new Uint8Array([...WASM_HEADER, 0x00, name.length + 1, name.length, ...name]);
}

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    name: "Posterize",
    version: "1.0.0",
    description: "Reduces each channel to a few levels.",
    settings: [{ key: "levels", type: "number", label: "Levels", default: 4, min: 2, max: 16, step: 1 }],
    ...overrides,
  };
}

function uploadForm(module: Uint8Array<ArrayBuffer>, manifestText: string = JSON.stringify(manifest())) {
  const form = new FormData();
  form.set("module", new Blob([module], { type: "application/wasm" }), "node.wasm");
  form.set("manifest", manifestText);
  return form;
}

function sha256Of(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function upload(person: TestPerson, module = wasmModule()) {
  const response = await call(app, "/v1/hub/nodes", { method: "POST", cookie: person.cookie, body: uploadForm(module) });
  expect(response.status).toBe(201);
  return readJson(response);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  expect(requireResponseRecord(body.error).code).toBe(code);
}

describe("POST /v1/hub/nodes", () => {
  it("stores the module under its SHA-256 with the manifest marked unverified", async () => {
    const owner = await signedInPerson("Lin");
    const module = wasmModule();
    const body = await upload(owner, module);

    expectExactKeys(body, NODE_KEYS);
    expectExactKeys(requireResponseRecord(body.owner), AUTHOR_KEYS);
    assertNoSensitiveFields(body);
    expect(body).toMatchObject({
      sha256: sha256Of(module),
      name: "Posterize",
      version: "1.0.0",
      manifestVerified: false,
      sizeBytes: module.byteLength,
      owner: { id: owner.id, name: "Lin" },
      manifest: manifest(),
    });
    const [row] = await db.select().from(hubNode).where(eq(hubNode.sha256, sha256Of(module)));
    expect(row?.module).toEqual(module);
  });

  it("accepts an API key", async () => {
    const owner = await signedInPerson();
    const key = await apiKeyFor(app, owner);
    const response = await call(app, "/v1/hub/nodes", { method: "POST", apiKey: key, body: uploadForm(wasmModule()) });
    expect(response.status).toBe(201);
  });

  it("answers 409 to the same bytes uploaded again, by anyone", async () => {
    const owner = await signedInPerson();
    const other = await signedInPerson();
    const module = wasmModule();
    await upload(owner, module);
    const response = await call(app, "/v1/hub/nodes", { method: "POST", cookie: other.cookie, body: uploadForm(module) });
    await expectError(response, 409, "NODE_EXISTS");
    const [row] = await db.select({ ownerId: hubNode.ownerId }).from(hubNode).where(eq(hubNode.sha256, sha256Of(module)));
    expect(row?.ownerId).toBe(owner.id);
  });

  it("refuses anonymous callers, non-WebAssembly bytes and bad manifests, storing nothing", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubNode);
    await expectError(await call(app, "/v1/hub/nodes", { method: "POST", body: uploadForm(wasmModule()) }), 401, "UNAUTHORIZED");
    const notWasm = new TextEncoder().encode("(module)") as Uint8Array<ArrayBuffer>;
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: uploadForm(notWasm) }),
      400,
      "INVALID_MODULE",
    );
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: uploadForm(wasmModule(), "{not json") }),
      400,
      "INVALID_MANIFEST",
    );
    await expectError(
      await call(app, "/v1/hub/nodes", {
        method: "POST",
        cookie: owner.cookie,
        body: uploadForm(wasmModule(), JSON.stringify(manifest({ version: "one", extra: true }))),
      }),
      400,
      "VALIDATION_FAILED",
    );
    const missingManifest = new FormData();
    missingManifest.set("module", new Blob([wasmModule()]), "node.wasm");
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: missingManifest }),
      400,
      "VALIDATION_FAILED",
    );
    expect(await db.$count(hubNode)).toBe(before);
  });

  it("refuses modules over 4 MB", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubNode);
    const big = new Uint8Array(4 * 1024 * 1024 + 1);
    big.set(WASM_HEADER);
    const response = await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: uploadForm(big) });
    await expectError(response, 413, "PAYLOAD_TOO_LARGE");
    expect(await db.$count(hubNode)).toBe(before);
  });
});

describe("GET /v1/hub/nodes and /v1/hub/nodes/{sha256}", () => {
  it("lists and returns metadata without the module bytes", async () => {
    const owner = await signedInPerson();
    const name = `Node ${crypto.randomUUID().slice(0, 8)}`;
    const module = wasmModule();
    const response = await call(app, "/v1/hub/nodes", {
      method: "POST",
      cookie: owner.cookie,
      body: uploadForm(module, JSON.stringify(manifest({ name }))),
    });
    expect(response.status).toBe(201);

    const list = await readJson(await call(app, `/v1/hub/nodes?q=${encodeURIComponent(name)}`));
    expectExactKeys(list, ["items", "nextCursor"]);
    const items = list.items as Record<string, unknown>[];
    expect(items.map((item) => item.sha256)).toEqual([sha256Of(module)]);
    for (const item of items) {
      expectExactKeys(item, NODE_KEYS);
      assertNoSensitiveFields(item);
    }

    const detail = await call(app, `/v1/hub/nodes/${sha256Of(module)}`);
    expect(detail.status).toBe(200);
    expectExactKeys(await readJson(detail), NODE_KEYS);
  });

  it("answers 404 for unknown hashes and 400 for malformed ones", async () => {
    await expectError(await call(app, `/v1/hub/nodes/${"0".repeat(64)}`), 404, "NOT_FOUND");
    await expectError(await call(app, "/v1/hub/nodes/not-a-hash"), 400, "VALIDATION_FAILED");
  });
});

describe("GET /v1/hub/nodes/{sha256}/module", () => {
  it("serves the exact bytes with immutable caching to any origin, without credentials", async () => {
    const owner = await signedInPerson();
    const module = wasmModule();
    await upload(owner, module);
    const response = await call(app, `/v1/hub/nodes/${sha256Of(module)}/module`, {
      headers: { origin: "https://elsewhere.example" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/wasm");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("etag")).toBe(`"${sha256Of(module)}"`);
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(sha256Of(bytes)).toBe(sha256Of(module));
  });

  it("answers 304 when the cached copy is current", async () => {
    const owner = await signedInPerson();
    const module = wasmModule();
    await upload(owner, module);
    const response = await call(app, `/v1/hub/nodes/${sha256Of(module)}/module`, {
      headers: { "if-none-match": `"${sha256Of(module)}"` },
    });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  it("answers 404 for modules that do not exist", async () => {
    await expectError(await call(app, `/v1/hub/nodes/${"f".repeat(64)}/module`), 404, "NOT_FOUND");
  });
});
