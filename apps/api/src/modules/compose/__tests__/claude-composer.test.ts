import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { importPipelineFile } from "@hexlode/format";

import { createClaudeComposer } from "../claude-composer";
import { composeAnswerJsonSchema, composeSystemPrompt } from "../compose-prompt";
import { ComposeError } from "../composer";
import { answerWithUnknownPort, modelMessage, validAnswer } from "./answers";
import type { FakeAnthropicState } from "./fake-anthropic";
import { FakeApiError } from "./fake-anthropic";

const fake = vi.hoisted((): FakeAnthropicState => ({ calls: [], answers: [], constructorOptions: [] }));

vi.mock("@anthropic-ai/sdk", async () => {
  const { createFakeAnthropicModule } = await import("./fake-anthropic");
  return createFakeAnthropicModule(fake);
});

const PROMPT = "Shrink my photos for the web and zip them";

function composer() {
  return createClaudeComposer({ apiKey: "test-key", model: "claude-opus-5-5" });
}

async function composeFailure(promise: Promise<unknown>): Promise<ComposeError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof ComposeError)) throw new Error("expected a ComposeError");
  return error;
}

function sentMessages(index: number) {
  return fake.calls[index]?.params.messages as { role: string; content: unknown }[];
}

beforeEach(() => {
  fake.calls.length = 0;
  fake.answers.length = 0;
  fake.constructorOptions.length = 0;
});

describe("createClaudeComposer", () => {
  it("returns the pipeline of a valid answer, after one call", async () => {
    fake.answers.push(modelMessage(validAnswer()));
    const result = await composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal);

    expect(fake.calls).toHaveLength(1);
    expect(result.summary).toBe(validAnswer().summary);
    const opened = importPipelineFile(JSON.stringify(result.file));
    expect(opened.pipeline.nodes.map((node) => node.type)).toEqual(["files", "resize", "convert", "output"]);
    expect(result.stats).toEqual({
      attempts: 1,
      invalidAnswers: 0,
      inputTokens: 120,
      outputTokens: 340,
      cacheReadTokens: 9000,
      cacheWriteTokens: 0,
    });
  });

  it("asks with the cached system prompt, the structured answer format and nothing else", async () => {
    fake.answers.push(modelMessage(validAnswer()));
    const signal = new AbortController().signal;
    await composer().compose({ prompt: PROMPT, current: null }, signal);

    const [call] = fake.calls;
    expect(call?.params).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 16_000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: composeSystemPrompt(), cache_control: { type: "ephemeral" } }],
      output_config: { effort: "medium", format: { type: "json_schema", schema: composeAnswerJsonSchema() } },
    });
    expect(call?.params).not.toHaveProperty("tools");
    expect(call?.params).not.toHaveProperty("tool_choice");
    expect(call?.options?.signal).toBe(signal);
    expect(sentMessages(0)).toEqual([
      { role: "user", content: JSON.stringify({ description: PROMPT, currentPipeline: null }) },
    ]);
    expect(fake.constructorOptions).toEqual([{ apiKey: "test-key", maxRetries: 1, timeout: 70_000 }]);
  });

  it("sends the same system prompt and answer format on every call", async () => {
    fake.answers.push(modelMessage(validAnswer()), modelMessage(validAnswer()));
    const instance = composer();
    await instance.compose({ prompt: PROMPT, current: null }, new AbortController().signal);
    await instance.compose({ prompt: "Something else entirely", current: null }, new AbortController().signal);
    const [first, second] = fake.calls;
    expect(JSON.stringify(second?.params.system)).toBe(JSON.stringify(first?.params.system));
    expect(JSON.stringify(second?.params.output_config)).toBe(JSON.stringify(first?.params.output_config));
  });

  it("sends a refused answer back once with the reasons, and returns the corrected pipeline", async () => {
    fake.answers.push(modelMessage(answerWithUnknownPort()), modelMessage(validAnswer()));
    const result = await composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal);

    expect(fake.calls).toHaveLength(2);
    expect(result.stats).toMatchObject({ attempts: 2, invalidAnswers: 1, inputTokens: 240, outputTokens: 680 });
    const retry = sentMessages(1);
    expect(retry).toHaveLength(3);
    expect(retry[1]).toEqual({ role: "assistant", content: modelMessage(answerWithUnknownPort()).content });
    expect(retry[2]?.role).toBe("user");
    expect(String(retry[2]?.content)).toContain("output it does not have");
    expect(result.file.pipeline.connections).toHaveLength(3);
  });

  it("gives up after a second refused answer", async () => {
    fake.answers.push(
      modelMessage(answerWithUnknownPort()),
      modelMessage("not json at all"),
      modelMessage(validAnswer()),
    );
    const error = await composeFailure(
      composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal),
    );

    expect(error.failure).toBe("invalid");
    expect(error.stats).toMatchObject({ attempts: 2, invalidAnswers: 2 });
    expect(fake.calls).toHaveLength(2);
    expect(fake.answers).toHaveLength(1);
  });

  it("asks again for a smaller pipeline when the answer was cut off", async () => {
    fake.answers.push(modelMessage('{"name": "Web', "max_tokens"), modelMessage(validAnswer()));
    const result = await composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal);
    expect(result.stats.invalidAnswers).toBe(1);
    expect(String(sentMessages(1)[2]?.content)).toContain("cut off");
  });

  it("stops at once when the model declines the description", async () => {
    fake.answers.push(modelMessage("", "refusal"), modelMessage(validAnswer()));
    const error = await composeFailure(
      composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal),
    );
    expect(error.failure).toBe("refused");
    expect(fake.calls).toHaveLength(1);
  });

  it("reports the model's API failing as unavailable, with its status", async () => {
    fake.answers.push(new FakeApiError(529));
    const error = await composeFailure(
      composer().compose({ prompt: PROMPT, current: null }, new AbortController().signal),
    );
    expect(error.failure).toBe("unavailable");
    expect(error.upstreamStatus).toBe(529);
  });
});
