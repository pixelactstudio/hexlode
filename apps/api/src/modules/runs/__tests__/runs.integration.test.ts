import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";

import { RUN_FILE_MAX_BYTES, RUN_MAX_FILES } from "@hexlode/api-contract/runs/runs.constants";
import { RunReportSchema } from "@hexlode/api-contract/runs/runs.responses";
import { customNodeModule } from "@hexlode/core/testing/wasm-modules";
import { db } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";
import { expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp, TestPerson } from "../../../__tests__/harness";
import { apiKeyFor, call, createTestApp, readJson, signedInPerson } from "../../../__tests__/harness";
import { RUNS_FORM_MAX_PARTS } from "../../../constants";
import { env } from "../../../env";
import type { RunsSettings } from "../runs.routes";
import type { NativeCustomNode, NativeEngine, NativeRunResult } from "../native-engine";
import {
  customPipelineText,
  decodeQoi,
  fixture,
  pipelineText,
  readStoredZip,
  unsupportedPipelineText,
  webpSize,
} from "./runs-fixtures";

const NATIVE_NODE_TYPES = [
  "files",
  "filter",
  "resize",
  "crop",
  "rotate",
  "strip-metadata",
  "convert",
  "rename",
  "output",
  "custom",
];

/** A custom node in the Hub, written straight to the table, archived when asked. */
async function hubModule(owner: TestPerson, module: Uint8Array, options: { archived?: boolean } = {}) {
  const sha256 = createHash("sha256").update(module).digest("hex");
  await db.insert(hubNode).values({
    sha256,
    ownerId: owner.id,
    name: `Node ${sha256.slice(0, 8)}`,
    version: "1.0.0",
    manifest: { name: "Invert", version: "1.0.0", description: "", settings: { type: "object", properties: {} } },
    sizeBytes: module.byteLength,
    module,
    ...(options.archived ? { archivedAt: new Date() } : {}),
  });
  return { sha256, id: `@test/node-${sha256.slice(0, 8)}@1.0.0` };
}

/** Bytes that stand for a module: the fake engine never reads them. */
function fakeModuleBytes() {
  return new TextEncoder().encode(`module ${crypto.randomUUID()}`);
}

function completeResult(overrides: Partial<NativeRunResult> = {}): NativeRunResult {
  return {
    status: "complete",
    elapsedMs: 12.5,
    outputs: [{ path: "photo.webp", bytes: Buffer.from("RIFF-fake-webp"), format: "webp" }],
    warnings: [],
    failures: [],
    ...overrides,
  };
}

/** An engine that answers without native code, so the route's own rules are tested on every machine. */
function fakeEngine(run: NativeEngine["run"] = () => Promise.resolve(completeResult())): NativeEngine {
  return { nodeTypes: new Set(NATIVE_NODE_TYPES), run };
}

function runsApp(settings: Partial<RunsSettings> = {}): TestApp {
  return createTestApp({ runs: { enabled: true, loadEngine: () => fakeEngine(), ...settings } });
}

function runForm(options: { pipeline?: string; files?: { name: string; bytes: Uint8Array<ArrayBuffer> }[] } = {}) {
  const form = new FormData();
  form.set(
    "pipeline",
    new Blob([options.pipeline ?? pipelineText()], { type: "application/json" }),
    "pipeline.hexlode",
  );
  for (const file of options.files ?? [{ name: "photo.jpg", bytes: fixture("photo.jpg") }]) {
    form.append("files", new Blob([file.bytes], { type: "application/octet-stream" }), file.name);
  }
  return form;
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  const error = requireResponseRecord(body.error);
  expect(error.code).toBe(code);
  return error;
}

function ignore() {
  return undefined;
}

/** A promise the test settles by hand, to hold a run in progress. */
function deferred<T>() {
  let resolve: (value: T) => void = ignore;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("POST /v1/runs without HEXLODE_RUNS_ENABLED", () => {
  it("answers 404 in the error envelope, even to a signed-in caller", async () => {
    const app = createTestApp();
    const person = await signedInPerson();
    const error = await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      404,
      "NOT_FOUND",
    );
    expect(error.message).toBe("Route not found");
  });

  it("is still described in the OpenAPI document", async () => {
    const document = await readJson(await call(createTestApp(), "/openapi.json"));
    const operations = Object.entries(requireResponseRecord(document.paths)).flatMap(([path, item]) =>
      Object.values(requireResponseRecord(item)).map((operation): Record<string, unknown> => ({
        path,
        ...requireResponseRecord(operation),
      })),
    );
    const operation = operations.find((candidate) => candidate.operationId === "runsCreate");
    if (!operation) throw new Error("runsCreate is not in the OpenAPI document");
    expect(operation.path).toMatch(/^\/v1\/runs\/?$/);
    const content = requireResponseRecord(
      requireResponseRecord(requireResponseRecord(operation.responses)["200"]).content,
    );
    expect(Object.keys(content)).toEqual(["application/zip"]);
  });
});

describe("POST /v1/runs", () => {
  it("refuses anonymous callers", async () => {
    await expectError(await call(runsApp(), "/v1/runs", { method: "POST", body: runForm() }), 401, "UNAUTHORIZED");
  });

  it("answers a zip of the delivered files and a report, for a session or an API key", async () => {
    const app = runsApp();
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    for (const credentials of [{ cookie: person.cookie }, { apiKey: key }]) {
      const response = await call(app, "/v1/runs", { method: "POST", body: runForm(), ...credentials });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/zip");
      expect(response.headers.get("content-disposition")).toBe('attachment; filename="hexlode-run.zip"');
      const entries = readStoredZip(new Uint8Array(await response.arrayBuffer()));
      expect([...entries.keys()]).toEqual(["outputs/photo.webp", "report.json"]);
      expect(new TextDecoder().decode(entries.get("outputs/photo.webp"))).toBe("RIFF-fake-webp");
      const report = RunReportSchema.parse(JSON.parse(new TextDecoder().decode(entries.get("report.json"))));
      expect(report).toEqual({
        status: "complete",
        elapsedMs: 12.5,
        files: 1,
        outputs: [{ path: "photo.webp", format: "webp", bytes: 14 }],
        warnings: [],
        failures: [],
      });
    }
  });

  it("refuses an image over the per-file limit with 413 before running anything", async () => {
    let ran = false;
    const app = runsApp({
      loadEngine: () =>
        fakeEngine(() => {
          ran = true;
          return Promise.resolve(completeResult());
        }),
    });
    const person = await signedInPerson();
    const body = runForm({ files: [{ name: "huge.jpg", bytes: new Uint8Array(RUN_FILE_MAX_BYTES + 1) }] });
    await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body }),
      413,
      "FILE_TOO_LARGE",
    );
    expect(ran).toBe(false);
  });

  it("refuses more files than a run takes", async () => {
    const person = await signedInPerson();
    const photo = fixture("photo.jpg");
    const files = Array.from({ length: RUN_MAX_FILES + 1 }, (_, index) => ({ name: `${index}.jpg`, bytes: photo }));
    const error = await expectError(
      await call(runsApp(), "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm({ files }) }),
      400,
      "VALIDATION_FAILED",
    );
    const issues = requireResponseRecord(error.details).issues as { path: string }[];
    expect(issues.map((issue) => issue.path)).toContain("files");
  });

  it("refuses a pipeline with nodes the native engine does not run, listing them", async () => {
    const person = await signedInPerson();
    const error = await expectError(
      await call(runsApp(), "/v1/runs", {
        method: "POST",
        cookie: person.cookie,
        body: runForm({ pipeline: unsupportedPipelineText() }),
      }),
      400,
      "UNSUPPORTED_NODES",
    );
    expect(error.details).toEqual({ nodeTypes: ["palette"] });
  });

  it("runs custom nodes from their modules in the Hub, archived ones included", async () => {
    const owner = await signedInPerson();
    const live = await hubModule(owner, fakeModuleBytes());
    const archived = await hubModule(owner, fakeModuleBytes(), { archived: true });
    const received: NativeCustomNode[][] = [];
    const app = runsApp({
      loadEngine: () =>
        fakeEngine((_pipeline, _files, _options, customNodes) => {
          received.push(customNodes);
          return Promise.resolve(completeResult());
        }),
    });
    const body = runForm({ pipeline: customPipelineText([live, archived, live]) });
    expect((await call(app, "/v1/runs", { method: "POST", cookie: owner.cookie, body })).status).toBe(200);
    expect(received).toHaveLength(1);
    const modules = received[0] ?? [];
    expect(modules.map((module) => module.sha256).toSorted()).toEqual([live.sha256, archived.sha256].toSorted());
    for (const module of modules) {
      expect(createHash("sha256").update(module.bytes).digest("hex")).toBe(module.sha256);
    }
  });

  it("refuses custom nodes the Hub does not hold with 400 before running anything", async () => {
    let ran = false;
    const app = runsApp({
      loadEngine: () =>
        fakeEngine(() => {
          ran = true;
          return Promise.resolve(completeResult());
        }),
    });
    const person = await signedInPerson();
    const held = await hubModule(person, fakeModuleBytes());
    const unknown = { sha256: "9".repeat(64), id: "@test/gone@1.0.0" };
    const body = runForm({ pipeline: customPipelineText([held, unknown]) });
    const error = await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body }),
      400,
      "CUSTOM_NODE_NOT_FOUND",
    );
    expect(error.details).toEqual({ customNodes: [unknown] });
    expect(ran).toBe(false);
  });

  it("refuses custom nodes as unsupported when the engine does not run them", async () => {
    const person = await signedInPerson();
    const node = await hubModule(person, fakeModuleBytes());
    const app = runsApp({
      loadEngine: () => ({ nodeTypes: new Set(["files", "output"]), run: () => Promise.resolve(completeResult()) }),
    });
    const body = runForm({ pipeline: customPipelineText([node]) });
    const error = await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body }),
      400,
      "UNSUPPORTED_NODES",
    );
    expect(error.details).toEqual({ nodeTypes: ["custom"] });
  });

  it("turns the binding's custom node refusals into 400s with the host's code", async () => {
    const person = await signedInPerson();
    const node = await hubModule(person, fakeModuleBytes());
    const body = () => runForm({ pipeline: customPipelineText([node]) });
    const refusing = runsApp({
      loadEngine: () =>
        fakeEngine(() =>
          Promise.reject(
            new Error(`invalid_custom_node: hash_mismatch: The custom node ${node.id} (${node.sha256}) cannot run.`),
          ),
        ),
    });
    const error = await expectError(
      await call(refusing, "/v1/runs", { method: "POST", cookie: person.cookie, body: body() }),
      400,
      "INVALID_CUSTOM_NODE",
    );
    expect(error.details).toEqual({ code: "hash_mismatch" });
    expect(error.message).toBe(`The custom node ${node.id} (${node.sha256}) cannot run.`);

    const missing = runsApp({
      loadEngine: () =>
        fakeEngine(() => Promise.reject(new Error("custom_node_missing: This pipeline needs a custom node."))),
    });
    await expectError(
      await call(missing, "/v1/runs", { method: "POST", cookie: person.cookie, body: body() }),
      400,
      "CUSTOM_NODE_NOT_FOUND",
    );
  });

  it("refuses a file that is not a pipeline with the format's reason", async () => {
    const person = await signedInPerson();
    const error = await expectError(
      await call(runsApp(), "/v1/runs", {
        method: "POST",
        cookie: person.cookie,
        body: runForm({ pipeline: '{"format":"something"}' }),
      }),
      400,
      "INVALID_PIPELINE",
    );
    expect(error.details).toEqual({ reason: "not_pipeline_file" });
  });

  it("answers 503 RUNS_UNAVAILABLE when the native engine is missing", async () => {
    const person = await signedInPerson();
    const app = createTestApp({ runs: { enabled: true, loadEngine: () => null } });
    await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      503,
      "RUNS_UNAVAILABLE",
    );
  });

  it("answers 503 with Retry-After while every run slot is taken, and runs again once one frees", async () => {
    const gate = deferred<NativeRunResult>();
    const entered = deferred<undefined>();
    let calls = 0;
    const app = runsApp({
      maxConcurrent: 1,
      loadEngine: () =>
        fakeEngine(() => {
          calls += 1;
          if (calls > 1) return Promise.resolve(completeResult());
          entered.resolve(undefined);
          return gate.promise;
        }),
    });
    const first = await signedInPerson();
    const second = await signedInPerson();

    const running = call(app, "/v1/runs", { method: "POST", cookie: first.cookie, body: runForm() });
    await entered.promise;
    const busy = await call(app, "/v1/runs", { method: "POST", cookie: second.cookie, body: runForm() });
    expect(busy.headers.get("retry-after")).toBe("15");
    await expectError(busy, 503, "RUNS_BUSY");

    gate.resolve(completeResult());
    expect((await running).status).toBe(200);
    expect((await call(app, "/v1/runs", { method: "POST", cookie: second.cookie, body: runForm() })).status).toBe(200);
  });

  it("answers 429 to a caller who already has a run in progress", async () => {
    const gate = deferred<NativeRunResult>();
    const entered = deferred<undefined>();
    const app = runsApp({
      maxConcurrent: 2,
      maxConcurrentPerCaller: 1,
      loadEngine: () =>
        fakeEngine(() => {
          entered.resolve(undefined);
          return gate.promise;
        }),
    });
    const person = await signedInPerson();
    const running = call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() });
    await entered.promise;
    const second = await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() });
    expect(second.headers.get("retry-after")).toBe("15");
    await expectError(second, 429, "RUN_IN_PROGRESS");
    gate.resolve(completeResult());
    expect((await running).status).toBe(200);
  });

  it("holds one run per user, whether it came with a session or an API key", async () => {
    const gate = deferred<NativeRunResult>();
    const entered = deferred<undefined>();
    const app = runsApp({
      maxConcurrent: 2,
      maxConcurrentPerCaller: 1,
      loadEngine: () =>
        fakeEngine(() => {
          entered.resolve(undefined);
          return gate.promise;
        }),
    });
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    const running = call(app, "/v1/runs", { method: "POST", apiKey: key, body: runForm() });
    await entered.promise;
    await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      429,
      "RUN_IN_PROGRESS",
    );
    gate.resolve(completeResult());
    expect((await running).status).toBe(200);
  });

  it("takes the run slot before it reads the body", async () => {
    const gate = deferred<NativeRunResult>();
    const entered = deferred<undefined>();
    const app = runsApp({
      maxConcurrent: 1,
      loadEngine: () =>
        fakeEngine(() => {
          entered.resolve(undefined);
          return gate.promise;
        }),
    });
    const first = await signedInPerson();
    const second = await signedInPerson();
    const running = call(app, "/v1/runs", { method: "POST", cookie: first.cookie, body: runForm() });
    await entered.promise;
    // Without a slot the body is never parsed, so its missing files go unnoticed.
    const unread = new FormData();
    unread.set("pipeline", pipelineText());
    const busy = await call(app, "/v1/runs", { method: "POST", cookie: second.cookie, body: unread });
    await expectError(busy, 503, "RUNS_BUSY");
    gate.resolve(completeResult());
    expect((await running).status).toBe(200);
    await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: second.cookie, body: unread }),
      400,
      "VALIDATION_FAILED",
    );
  });

  it("refuses a form of many small parts before parsing it", async () => {
    const person = await signedInPerson();
    const crowded = runForm();
    for (let index = 0; index < RUNS_FORM_MAX_PARTS; index += 1) crowded.append(`extra${index}`, "x");
    await expectError(
      await call(runsApp(), "/v1/runs", { method: "POST", cookie: person.cookie, body: crowded }),
      400,
      "TOO_MANY_PARTS",
    );
    const encoded = Array.from({ length: RUNS_FORM_MAX_PARTS + 1 }, (_, index) => `extra${index}=x`).join("&");
    await expectError(
      await call(runsApp(), "/v1/runs", {
        method: "POST",
        cookie: person.cookie,
        body: encoded,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      400,
      "TOO_MANY_PARTS",
    );
  });

  it("answers 411 to a body without a Content-Length, before running anything", async () => {
    let ran = false;
    const app = runsApp({
      loadEngine: () =>
        fakeEngine(() => {
          ran = true;
          return Promise.resolve(completeResult());
        }),
    });
    const person = await signedInPerson();
    await expectError(
      await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm(), omitContentLength: true }),
      411,
      "LENGTH_REQUIRED",
    );
    expect(ran).toBe(false);
  });

  it("limits the runs each user starts per hour, across their session and API keys", async () => {
    const app = runsApp({ perCallerPerHour: 1 });
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    expect((await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() })).status).toBe(200);
    await expectError(
      await call(app, "/v1/runs", { method: "POST", apiKey: key, body: runForm() }),
      429,
      "RATE_LIMITED",
    );
  });

  it("limits the runs each caller starts per hour", async () => {
    const app = runsApp({ perCallerPerHour: 1 });
    const person = await signedInPerson();
    expect((await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() })).status).toBe(200);
    const limited = await call(app, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    await expectError(limited, 429, "RATE_LIMITED");
    const other = await signedInPerson();
    expect((await call(app, "/v1/runs", { method: "POST", cookie: other.cookie, body: runForm() })).status).toBe(200);
  });

  it("turns binding refusals into the envelope and a run past its time limit into 503", async () => {
    const person = await signedInPerson();
    const refusing = runsApp({
      loadEngine: () =>
        fakeEngine(() => Promise.reject(new Error("image_too_large: File 0: The image dimensions are too large."))),
    });
    const error = await expectError(
      await call(refusing, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      413,
      "IMAGE_TOO_LARGE",
    );
    expect(error.message).toBe("File 0: The image dimensions are too large.");

    const slow = runsApp({
      loadEngine: () => fakeEngine(() => Promise.resolve(completeResult({ status: "timed-out", outputs: [] }))),
    });
    await expectError(
      await call(slow, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      503,
      "RUN_TIMED_OUT",
    );

    const broken = runsApp({
      loadEngine: () =>
        fakeEngine(() => Promise.reject(new Error("internal: The native engine stopped unexpectedly."))),
    });
    const failed = await expectError(
      await call(broken, "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() }),
      500,
      "RUN_FAILED",
    );
    expect(failed.message).toBe("The run failed");
  });
});

const NAPI_PATH = env.HEXLODE_NAPI_PATH;

function nativeApp() {
  return createTestApp({ runs: { enabled: true } });
}

describe.skipIf(!NAPI_PATH)(
  "POST /v1/runs through the native engine (skipped unless HEXLODE_NAPI_PATH names the built hexlode-napi library)",
  () => {
    it("resizes then converts a JPEG into a WebP of the new size, with a report", async () => {
      const person = await signedInPerson();
      const response = await call(nativeApp(), "/v1/runs", { method: "POST", cookie: person.cookie, body: runForm() });
      expect(response.status).toBe(200);
      const entries = readStoredZip(new Uint8Array(await response.arrayBuffer()));
      expect([...entries.keys()].toSorted()).toEqual(["outputs/photo.webp", "report.json"]);
      const webp = entries.get("outputs/photo.webp");
      if (!webp) throw new Error("the zip has no WebP file");
      expect(webpSize(webp)).toEqual({ width: 24, height: 16 });
      const report = RunReportSchema.parse(JSON.parse(new TextDecoder().decode(entries.get("report.json"))));
      expect(report.status).toBe("complete");
      expect(report.files).toBe(1);
      expect(report.failures).toEqual([]);
      expect(report.outputs).toEqual([{ path: "photo.webp", format: "webp", bytes: webp.byteLength }]);
    });

    it("runs a custom node from an archived module in the Hub", async () => {
      const person = await signedInPerson();
      // The module declares a memory maximum of 512 MB, as hosts require.
      const node = await hubModule(person, customNodeModule({ memory: { minimum: 1, maximum: 8192 } }), {
        archived: true,
      });
      const pipeline = customPipelineText([node], [{ id: "convert", type: "convert", settings: { format: "qoi" } }]);
      const response = await call(nativeApp(), "/v1/runs", {
        method: "POST",
        cookie: person.cookie,
        body: runForm({ pipeline }),
      });
      expect(response.status).toBe(200);
      const entries = readStoredZip(new Uint8Array(await response.arrayBuffer()));
      const qoi = entries.get("outputs/photo.qoi");
      if (!qoi) throw new Error(`the zip has no QOI file: ${[...entries.keys()].join(", ")}`);
      const image = decodeQoi(qoi);
      expect({ width: image.width, height: image.height }).toEqual({ width: 48, height: 32 });
      // `photo.jpg` is red on the left and blue on the right; inverted, cyan and yellow.
      const [leftRed = 0, leftGreen = 0, leftBlue = 0] = image.pixel(4, 16);
      const [rightRed = 0, rightGreen = 0, rightBlue = 0] = image.pixel(44, 16);
      expect(leftRed).toBeLessThan(64);
      expect(Math.min(leftGreen, leftBlue)).toBeGreaterThan(192);
      expect(Math.min(rightRed, rightGreen)).toBeGreaterThan(192);
      expect(rightBlue).toBeLessThan(64);
    });

    it("refuses a custom node whose module the engine cannot load, with the host's code", async () => {
      const person = await signedInPerson();
      const node = await hubModule(person, fakeModuleBytes());
      const error = await expectError(
        await call(nativeApp(), "/v1/runs", {
          method: "POST",
          cookie: person.cookie,
          body: runForm({ pipeline: customPipelineText([node]) }),
        }),
        400,
        "INVALID_CUSTOM_NODE",
      );
      expect(error.details).toEqual({ code: "invalid_module" });
      expect(error.message).toContain(node.sha256);
    });

    it("refuses a file that is not an image, naming its index", async () => {
      const person = await signedInPerson();
      const body = runForm({
        files: [{ name: "notes.jpg", bytes: new TextEncoder().encode("not an image") as Uint8Array<ArrayBuffer> }],
      });
      const error = await expectError(
        await call(nativeApp(), "/v1/runs", { method: "POST", cookie: person.cookie, body }),
        400,
        "INVALID_FILE",
      );
      expect(error.message).toMatch(/^File 0: /);
    });
  },
);
