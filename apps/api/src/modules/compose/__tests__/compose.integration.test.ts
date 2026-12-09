import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { COMPOSE_PROMPT_MAX_LENGTH } from "@hexlode/api-contract/compose/compose.constants";
import { ComposeResponseSchema } from "@hexlode/api-contract/compose/compose.responses";
import { importPipelineFile } from "@hexlode/format";
import { expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp } from "../../../__tests__/harness";
import { apiKeyFor, call, createTestApp, readJson, signedInPerson } from "../../../__tests__/harness";
import type { LogFields, Logger } from "../../../lib/logger";
import { createClaudeComposer } from "../claude-composer";
import { answerWithUnknownPort, modelMessage, validAnswer } from "./answers";
import type { FakeAnthropicState } from "./fake-anthropic";
import { FakeApiError } from "./fake-anthropic";

const fake = vi.hoisted((): FakeAnthropicState => ({ calls: [], answers: [], constructorOptions: [] }));

vi.mock("@anthropic-ai/sdk", async () => {
  const { createFakeAnthropicModule } = await import("./fake-anthropic");
  return createFakeAnthropicModule(fake);
});

const PROMPT = "Shrink my photos to 1600 pixels, make them WebP and zip them";

interface LogLine {
  event: string;
  fields: LogFields;
}

function recordingLogger(lines: LogLine[]): Logger {
  const record = (event: string, fields: LogFields = {}) => {
    lines.push({ event, fields });
  };
  return { info: record, warn: record, error: record };
}

function composeApp(options: { promptsPerDay?: number; lines?: LogLine[] } = {}): TestApp {
  return createTestApp({
    compose: {
      composer: createClaudeComposer({ apiKey: "test-key", model: "claude-opus-5-5" }),
      promptsPerDay: options.promptsPerDay ?? 10,
    },
    ...(options.lines ? { logger: recordingLogger(options.lines) } : {}),
  });
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  expect(requireResponseRecord(body.error).code).toBe(code);
}

function compose(app: TestApp, auth: { cookie?: string; apiKey?: string }, json: unknown) {
  return call(app, "/v1/compose", { method: "POST", ...auth, json });
}

/** A version 1 file of the shape the app saved before tools existed. */
function versionOneFile() {
  return {
    format: "hexlode-pipeline",
    version: 1,
    name: "Shrink",
    pipeline: {
      nodes: [
        { id: "files", type: "files", settings: {}, position: { x: 10, y: 20 } },
        { id: "resize", type: "resize", settings: { longestEdge: 800 }, position: { x: 300, y: 20 } },
      ],
      connections: [{ id: "c1", source: "files", sourcePort: "out", target: "resize" }],
    },
  };
}

beforeEach(() => {
  fake.calls.length = 0;
  fake.answers.length = 0;
  fake.constructorOptions.length = 0;
});

describe("POST /v1/compose", () => {
  it("answers a signed-in caller with a pipeline file the format opens, and a summary", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    fake.answers.push(modelMessage(validAnswer()));

    const response = await compose(app, { cookie: person.cookie }, { prompt: PROMPT });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, ["pipeline", "summary"]);
    expect(ComposeResponseSchema.parse(body)).toEqual(body);
    expect(body.summary).toBe(validAnswer().summary);
    const opened = importPipelineFile(JSON.stringify(body.pipeline));
    expect(opened.name).toBe("Web-ready WebP");
    expect(opened.pipeline.nodes.map((node) => node.type)).toEqual(["files", "resize", "convert", "output"]);
    expect(fake.calls).toHaveLength(1);
  });

  it("works with an API key as well as a session", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    const apiKey = await apiKeyFor(app, person);
    fake.answers.push(modelMessage(validAnswer()));
    expect((await compose(app, { apiKey }, { prompt: PROMPT })).status).toBe(200);
  });

  it("opens the pipeline to change with the format's parser and sends it on at the current version", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    fake.answers.push(modelMessage(validAnswer()));

    const response = await compose(
      app,
      { cookie: person.cookie },
      { prompt: "Also make them WebP", pipeline: versionOneFile() },
    );
    expect(response.status).toBe(200);
    const [firstMessage] = (fake.calls[0]?.params.messages ?? []) as { content: string }[];
    const sent = JSON.parse(firstMessage?.content ?? "null") as {
      description: string;
      currentPipeline: Record<string, unknown>;
    };
    expect(sent.description).toBe("Also make them WebP");
    expect(sent.currentPipeline).toMatchObject({ format: "hexlode-pipeline", version: 2, name: "Shrink" });

    const body = ComposeResponseSchema.parse(await readJson(response));
    const files = body.pipeline.pipeline.nodes.find((node) => node.id === "files");
    expect(files?.position).toEqual({ x: 10, y: 20 });
  });

  it("returns the corrected pipeline when the first answer was invalid", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    fake.answers.push(modelMessage(answerWithUnknownPort()), modelMessage(validAnswer()));

    const response = await compose(app, { cookie: person.cookie }, { prompt: PROMPT });
    expect(response.status).toBe(200);
    expect(fake.calls).toHaveLength(2);
    const body = ComposeResponseSchema.parse(await readJson(response));
    expect(body.pipeline.pipeline.connections.map((connection) => connection.sourcePort)).toEqual([
      "out",
      "out",
      "out",
    ]);
  });

  it("answers 503 COMPOSE_FAILED when no answer makes a valid pipeline", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    fake.answers.push(modelMessage(answerWithUnknownPort()), modelMessage(answerWithUnknownPort()));
    await expectError(await compose(app, { cookie: person.cookie }, { prompt: PROMPT }), 503, "COMPOSE_FAILED");
    expect(fake.calls).toHaveLength(2);
  });

  it("answers 503 COMPOSE_FAILED when the model declines, and COMPOSE_UNAVAILABLE when it cannot be reached", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    fake.answers.push(modelMessage("", "refusal"));
    await expectError(await compose(app, { cookie: person.cookie }, { prompt: PROMPT }), 503, "COMPOSE_FAILED");
    fake.answers.push(new FakeApiError(529));
    await expectError(await compose(app, { cookie: person.cookie }, { prompt: PROMPT }), 503, "COMPOSE_UNAVAILABLE");
  });

  it("counts prompts per user per day and answers 429 with Retry-After once they are used up", async () => {
    const app = composeApp({ promptsPerDay: 2 });
    const person = await signedInPerson();
    const apiKey = await apiKeyFor(app, person);
    fake.answers.push(
      modelMessage(validAnswer()),
      modelMessage(answerWithUnknownPort()),
      modelMessage(answerWithUnknownPort()),
    );

    expect((await compose(app, { cookie: person.cookie }, { prompt: PROMPT })).status).toBe(200);
    // A failed compose still used the model, so it counts too.
    expect((await compose(app, { apiKey }, { prompt: PROMPT })).status).toBe(503);
    const refused = await compose(app, { cookie: person.cookie }, { prompt: PROMPT });
    await expectError(refused, 429, "COMPOSE_QUOTA_EXCEEDED");
    const retryAfter = Number(refused.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);
    expect(fake.calls).toHaveLength(3);

    const someoneElse = await signedInPerson();
    fake.answers.push(modelMessage(validAnswer()));
    expect((await compose(app, { cookie: someoneElse.cookie }, { prompt: PROMPT })).status).toBe(200);
  });

  it("refuses anonymous callers without calling the model", async () => {
    const app = composeApp();
    await expectError(await compose(app, {}, { prompt: PROMPT }), 401, "UNAUTHORIZED");
    expect(fake.calls).toHaveLength(0);
  });

  it("refuses oversized and empty prompts without calling the model or counting them", async () => {
    const app = composeApp({ promptsPerDay: 1 });
    const person = await signedInPerson();
    for (const prompt of ["x".repeat(COMPOSE_PROMPT_MAX_LENGTH + 1), "   ", 42]) {
      await expectError(await compose(app, { cookie: person.cookie }, { prompt }), 400, "VALIDATION_FAILED");
    }
    await expectError(
      await compose(app, { cookie: person.cookie }, { prompt: PROMPT, extra: true }),
      400,
      "VALIDATION_FAILED",
    );
    expect(fake.calls).toHaveLength(0);
    fake.answers.push(modelMessage(validAnswer()));
    expect((await compose(app, { cookie: person.cookie }, { prompt: PROMPT })).status).toBe(200);
  });

  it("refuses a pipeline to change that the format does not open, or that uses custom nodes", async () => {
    const app = composeApp();
    const person = await signedInPerson();
    const unknownNode = versionOneFile();
    unknownNode.pipeline.nodes[1] = { id: "resize", type: "teleport", settings: {}, position: { x: 0, y: 0 } };
    await expectError(
      await compose(app, { cookie: person.cookie }, { prompt: PROMPT, pipeline: unknownNode }),
      400,
      "INVALID_PIPELINE",
    );

    const sha256 = "c".repeat(64);
    const custom = {
      ...versionOneFile(),
      version: 2,
      requires: { customNodes: [{ id: "someone/glow", sha256 }] },
    };
    custom.pipeline.nodes[1] = { id: "glow", type: `custom:${sha256}`, settings: {}, position: { x: 0, y: 0 } };
    custom.pipeline.connections[0] = { id: "c1", source: "files", sourcePort: "out", target: "glow" };
    await expectError(
      await compose(app, { cookie: person.cookie }, { prompt: PROMPT, pipeline: custom }),
      400,
      "CUSTOM_NODES_UNSUPPORTED",
    );

    const tooMany = versionOneFile();
    tooMany.pipeline.nodes = Array.from({ length: 61 }, (_, index) => ({
      id: `n${index}`,
      type: "rotate",
      settings: {},
      position: { x: 0, y: 0 },
    }));
    tooMany.pipeline.connections = [];
    await expectError(
      await compose(app, { cookie: person.cookie }, { prompt: PROMPT, pipeline: tooMany }),
      400,
      "VALIDATION_FAILED",
    );
    expect(fake.calls).toHaveLength(0);
  });

  it("logs counts and timings, never the prompt, the pipeline or the model's text", async () => {
    const lines: LogLine[] = [];
    const app = composeApp({ lines });
    const person = await signedInPerson();
    const secretPrompt = "Resize the photos of the secret-project-lighthouse launch";
    fake.answers.push(modelMessage(validAnswer()));
    expect(
      (await compose(app, { cookie: person.cookie }, { prompt: secretPrompt, pipeline: versionOneFile() })).status,
    ).toBe(200);

    const composeLine = lines.find((line) => line.event === "compose");
    expect(composeLine?.fields).toMatchObject({
      outcome: "composed",
      attempts: 1,
      invalidAnswers: 0,
      promptLength: secretPrompt.length,
      currentNodes: 2,
      nodes: 4,
      cacheReadTokens: 9000,
    });
    const logged = JSON.stringify(lines);
    for (const text of ["secret-project-lighthouse", "Web-ready WebP", validAnswer().summary, "longestEdge"]) {
      expect(logged).not.toContain(text);
    }
  });
});

describe("POST /v1/compose without an Anthropic API key", () => {
  it("answers 404 in the error envelope, before checking who is calling", async () => {
    const app = createTestApp({ compose: { composer: null } });
    const person = await signedInPerson();
    await expectError(await compose(app, { cookie: person.cookie }, { prompt: PROMPT }), 404, "NOT_FOUND");
    await expectError(await compose(app, {}, { prompt: PROMPT }), 404, "NOT_FOUND");
    expect(fake.calls).toHaveLength(0);
  });

  it("is still described in the OpenAPI document", async () => {
    const app = createTestApp({ compose: { composer: null } });
    const document = await readJson(await call(app, "/openapi.json"));
    const paths = requireResponseRecord(document.paths);
    const operation = requireResponseRecord(requireResponseRecord(paths["/v1/compose"] ?? paths["/v1/compose/"]).post);
    expect(operation.operationId).toBe("composePipeline");
    const responses = requireResponseRecord(operation.responses);
    expect(Object.keys(responses).toSorted()).toEqual(["200", "400", "401", "404", "413", "429", "500", "503"]);
  });
});
