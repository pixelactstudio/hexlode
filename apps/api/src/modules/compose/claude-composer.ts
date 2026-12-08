import Anthropic, { APIError } from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

import type { COMPOSE_MODELS } from "../../constants";
import {
  COMPOSE_ATTEMPT_TIMEOUT_MS,
  COMPOSE_EFFORT,
  COMPOSE_MAX_ATTEMPTS,
  COMPOSE_MAX_TOKENS,
  COMPOSE_SDK_MAX_RETRIES,
} from "../../constants";
import { checkComposeAnswer } from "./compose-answer";
import {
  composeAnswerJsonSchema,
  composeRetryMessage,
  composeSystemPrompt,
  composeUserMessage,
} from "./compose-prompt";
import type { Composer, ComposeStats } from "./composer";
import { ComposeError, emptyStats } from "./composer";

/** Lets the API re-run a declined request on another model, picked by the decline's category. */
const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

const CUT_OFF_ERROR =
  "The answer was cut off at the length limit. Answer with a smaller pipeline and a shorter summary.";

type ComposeModel = (typeof COMPOSE_MODELS)[number];

interface ClaudeComposerOptions {
  apiKey: string;
  model: ComposeModel;
}

function addUsage(stats: ComposeStats, message: BetaMessage) {
  stats.inputTokens += message.usage.input_tokens;
  stats.outputTokens += message.usage.output_tokens;
  stats.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
  stats.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
}

/** The answer's text. Thinking and fallback blocks come first; the structured answer is text. */
function answerText(message: BetaMessage) {
  let text = "";
  for (const block of message.content) {
    if (block.type === "text") text += block.text;
  }
  return text;
}

/**
 * Composes pipelines with Claude through the Messages API. Every request sends the same system
 * prompt, cached, and the same structured output format, so the model can answer with nothing but a
 * pipeline. An answer the format refuses goes back to the model once with the reasons.
 */
export function createClaudeComposer({ apiKey, model }: ClaudeComposerOptions): Composer {
  const client = new Anthropic({ apiKey, maxRetries: COMPOSE_SDK_MAX_RETRIES, timeout: COMPOSE_ATTEMPT_TIMEOUT_MS });

  async function requestAnswer(messages: BetaMessageParam[], signal: AbortSignal, stats: ComposeStats) {
    try {
      const message = await client.beta.messages
        .stream(
          {
            model,
            max_tokens: COMPOSE_MAX_TOKENS,
            betas: [SERVER_SIDE_FALLBACK_BETA],
            fallbacks: "default",
            system: [{ type: "text", text: composeSystemPrompt(), cache_control: { type: "ephemeral" } }],
            messages,
            output_config: {
              effort: COMPOSE_EFFORT,
              format: { type: "json_schema", schema: composeAnswerJsonSchema() },
            },
          },
          { signal },
        )
        .finalMessage();
      addUsage(stats, message);
      return message;
    } catch (error) {
      if (error instanceof APIError) {
        throw new ComposeError("unavailable", stats, typeof error.status === "number" ? error.status : undefined);
      }
      throw error;
    }
  }

  return {
    async compose({ prompt, current }, signal) {
      const stats = emptyStats();
      const messages: BetaMessageParam[] = [{ role: "user", content: composeUserMessage(prompt, current) }];
      for (let attempt = 1; attempt <= COMPOSE_MAX_ATTEMPTS; attempt += 1) {
        stats.attempts = attempt;
        const message = await requestAnswer(messages, signal, stats);
        if (message.stop_reason === "refusal") throw new ComposeError("refused", stats);
        const check =
          message.stop_reason === "max_tokens"
            ? { ok: false as const, errors: [CUT_OFF_ERROR] }
            : checkComposeAnswer(answerText(message), current);
        if (check.ok) return { file: check.file, summary: check.summary, stats };
        stats.invalidAnswers += 1;
        messages.push(
          { role: "assistant", content: message.content },
          { role: "user", content: composeRetryMessage(check.errors) },
        );
      }
      throw new ComposeError("invalid", stats);
    },
  };
}
