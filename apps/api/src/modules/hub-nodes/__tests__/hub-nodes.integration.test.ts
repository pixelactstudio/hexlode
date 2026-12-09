import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";
import { type CustomNodeModuleOptions, customNodeModule, INVERT_MANIFEST } from "@hexlode/core/testing/wasm-modules";
import { assertNoSensitiveFields, expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp, TestPerson } from "../../../__tests__/harness";
import { HUB_NODE_BUSY_RETRY_AFTER_SECONDS, HUB_NODE_FORM_MAX_PARTS } from "../../../constants";
import { createInspectionSlots } from "../inspection-slots";
import {
  apiKeyFor,
  AUTHOR_KEYS,
  call,
  createTestApp,
  NODE_KEYS,
  readJson,
  signedInPerson,
} from "../../../__tests__/harness";

let app: TestApp;

/** A fixed clock, so the uploads of one test always share a daily quota window. */
const MID_DAY = () => 1_800_000_000_000;

beforeAll(() => {
  app = createTestApp();
});

const WASM_HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

/** A custom node module that follows ABI version 1, labelled so each test uploads different bytes. */
function wasmModule(options: CustomNodeModuleOptions = {}): Uint8Array<ArrayBuffer> {
  return customNodeModule({ label: crypto.randomUUID(), ...options });
}

function uploadForm(module: Uint8Array<ArrayBuffer>) {
  const form = new FormData();
  form.set("module", new Blob([module], { type: "application/wasm" }), "node.wasm");
  return form;
}

function sha256Of(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function upload(person: TestPerson, module = wasmModule()) {
  const response = await call(app, "/v1/hub/nodes", {
    method: "POST",
    cookie: person.cookie,
    body: uploadForm(module),
  });
  expect(response.status).toBe(201);
  return readJson(response);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  const error = requireResponseRecord(body.error);
  expect(error.code).toBe(code);
  return error;
}

describe("POST /v1/hub/nodes", () => {
  it("checks the module, stores it under its SHA-256 and keeps the manifest the module reports", async () => {
    const owner = await signedInPerson("Lin");
    const module = wasmModule();
    const body = await upload(owner, module);

    expectExactKeys(body, NODE_KEYS);
    expectExactKeys(requireResponseRecord(body.owner), AUTHOR_KEYS);
    assertNoSensitiveFields(body);
    expect(body).toMatchObject({
      sha256: sha256Of(module),
      name: "Invert",
      version: "1.0.0",
      description: INVERT_MANIFEST.description,
      manifestVerified: true,
      sizeBytes: module.byteLength,
      owner: { id: owner.id, name: "Lin" },
      manifest: INVERT_MANIFEST,
    });
    const [row] = await db
      .select()
      .from(hubNode)
      .where(eq(hubNode.sha256, sha256Of(module)));
    expect(row?.module).toEqual(module);
    expect(row?.manifest).toEqual(INVERT_MANIFEST);
    expect(row?.manifestVerified).toBe(true);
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
    const response = await call(app, "/v1/hub/nodes", {
      method: "POST",
      cookie: other.cookie,
      body: uploadForm(module),
    });
    await expectError(response, 409, "NODE_EXISTS");
    const [row] = await db
      .select({ ownerId: hubNode.ownerId })
      .from(hubNode)
      .where(eq(hubNode.sha256, sha256Of(module)));
    expect(row?.ownerId).toBe(owner.id);
  });

  it("refuses a manifest sent by the uploader", async () => {
    const owner = await signedInPerson();
    const form = uploadForm(wasmModule());
    form.set("manifest", JSON.stringify({ ...INVERT_MANIFEST, name: "Something else" }));
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: form }),
      400,
      "VALIDATION_FAILED",
    );
  });

  it.each([
    ["invalid_module", () => new TextEncoder().encode("(module)") as Uint8Array<ArrayBuffer>],
    ["invalid_module", () => new Uint8Array(0)],
    ["has_imports", () => wasmModule({ withImport: true })],
    ["missing_export", () => wasmModule({ omit: ["hexlode_process"] })],
    ["bad_signature", () => wasmModule({ wrongManifestSignature: true })],
    ["abi_version", () => wasmModule({ abiVersion: 2 })],
    ["bad_manifest", () => wasmModule({ manifest: "{not json" })],
    [
      "bad_manifest",
      () =>
        wasmModule({
          manifest: { ...INVERT_MANIFEST, settings: { type: "object", properties: { x: { type: "array" } } } },
        }),
    ],
    ["out_of_memory", () => wasmModule({ memory: { minimum: 8193 } })],
    ["out_of_memory", () => wasmModule({ memory: { minimum: 1 } })],
    ["out_of_memory", () => wasmModule({ memory: { minimum: 1, maximum: 8193 } })],
    ["timeout", () => wasmModule({ manifestLoops: true })],
  ])("refuses a module that fails the %s check with 400 and stores nothing", async (check, build) => {
    const owner = await signedInPerson();
    const before = await db.$count(hubNode);
    const response = await call(app, "/v1/hub/nodes", {
      method: "POST",
      cookie: owner.cookie,
      body: uploadForm(build()),
    });
    const error = await expectError(response, 400, "INVALID_MODULE");
    expect(error.details).toEqual({ code: check });
    expect(await db.$count(hubNode)).toBe(before);
  });

  it("refuses a form of many small parts before parsing it, storing nothing", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubNode);
    const crowded = uploadForm(wasmModule());
    for (let index = 0; index < HUB_NODE_FORM_MAX_PARTS; index += 1) crowded.append(`extra${index}`, "x");
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: crowded }),
      400,
      "TOO_MANY_PARTS",
    );
    expect(await db.$count(hubNode)).toBe(before);
  });

  it("refuses anonymous callers and uploads without a module, storing nothing", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubNode);
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", body: uploadForm(wasmModule()) }),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await call(app, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: new FormData() }),
      400,
      "VALIDATION_FAILED",
    );
    expect(await db.$count(hubNode)).toBe(before);
  });

  it("limits the custom nodes each user uploads per day, across their session and API keys", async () => {
    const limited = createTestApp({ hubNodes: { uploadsPerDay: 2 }, now: MID_DAY });
    const owner = await signedInPerson();
    const key = await apiKeyFor(limited, owner);
    for (const credentials of [{ cookie: owner.cookie }, { apiKey: key }]) {
      const response = await call(limited, "/v1/hub/nodes", {
        method: "POST",
        ...credentials,
        body: uploadForm(wasmModule()),
      });
      expect(response.status).toBe(201);
    }
    const before = await db.$count(hubNode);
    const refused = await call(limited, "/v1/hub/nodes", {
      method: "POST",
      cookie: owner.cookie,
      body: uploadForm(wasmModule()),
    });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    await expectError(refused, 429, "NODE_QUOTA_EXCEEDED");
    expect(await db.$count(hubNode)).toBe(before);

    const other = await signedInPerson();
    const response = await call(limited, "/v1/hub/nodes", {
      method: "POST",
      cookie: other.cookie,
      body: uploadForm(wasmModule()),
    });
    expect(response.status).toBe(201);
  });

  it("refuses an upload that would take its owner past the stored module limit, archived nodes included", async () => {
    const module = wasmModule();
    const limited = createTestApp({ hubNodes: { storedBytesPerOwner: module.byteLength * 2 + 10 } });
    const owner = await signedInPerson();
    for (const bytes of [module, wasmModule()]) {
      const response = await call(limited, "/v1/hub/nodes", {
        method: "POST",
        cookie: owner.cookie,
        body: uploadForm(bytes),
      });
      expect(response.status).toBe(201);
    }
    await call(limited, `/v1/hub/nodes/${sha256Of(module)}/archive`, { method: "POST", cookie: owner.cookie });
    const before = await db.$count(hubNode);
    const error = await expectError(
      await call(limited, "/v1/hub/nodes", { method: "POST", cookie: owner.cookie, body: uploadForm(wasmModule()) }),
      413,
      "NODE_STORAGE_FULL",
    );
    expect(error.message).toContain(String(module.byteLength * 2 + 10));
    expect(await db.$count(hubNode)).toBe(before);

    const other = await signedInPerson();
    const response = await call(limited, "/v1/hub/nodes", {
      method: "POST",
      cookie: other.cookie,
      body: uploadForm(wasmModule()),
    });
    expect(response.status).toBe(201);
  });

  it("answers 503 with Retry-After while every module check is taken, and checks again once one frees", async () => {
    const inspections = createInspectionSlots(1);
    const limited = createTestApp({ hubNodes: { inspections } });
    const owner = await signedInPerson();
    const held = inspections.tryAcquire();
    expect(held).not.toBeNull();
    const before = await db.$count(hubNode);
    const busy = await call(limited, "/v1/hub/nodes", {
      method: "POST",
      cookie: owner.cookie,
      body: uploadForm(wasmModule()),
    });
    expect(busy.headers.get("retry-after")).toBe(String(HUB_NODE_BUSY_RETRY_AFTER_SECONDS));
    await expectError(busy, 503, "NODE_CHECKS_BUSY");
    expect(await db.$count(hubNode)).toBe(before);

    held?.();
    const response = await call(limited, "/v1/hub/nodes", {
      method: "POST",
      cookie: owner.cookie,
      body: uploadForm(wasmModule()),
    });
    expect(response.status).toBe(201);
    // The slot the upload took was given back.
    const again = inspections.tryAcquire();
    expect(again).not.toBeNull();
    again?.();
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
    const module = wasmModule({ manifest: { ...INVERT_MANIFEST, name } });
    await upload(owner, module);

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
