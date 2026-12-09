import { createMiddleware } from "hono/factory";

import { COMPOSE_ERROR_CODES } from "@hexlode/api-contract/compose/compose.constants";
import { composePipelineRoute } from "@hexlode/api-contract/compose/compose.contract";
import { ComposeResponseSchema } from "@hexlode/api-contract/compose/compose.responses";
import type { NamedPipeline } from "@hexlode/format";
import { importPipelineFile, isCustomNodeType, PipelineFileError } from "@hexlode/format";

import { COMPOSE_DEADLINE_MS, QUOTA_KEY_PREFIX } from "../../constants";
import type { AppError } from "../../lib/errors";
import { BadRequestError, NotFoundError, ServiceUnavailableError, TooManyRequestsError } from "../../lib/errors";
import type { AppEnv } from "../../lib/hono";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import type { Logger, LogFields } from "../../lib/logger";
import type { RateLimiter } from "../../lib/rate-limit";
import { requireCaller, requirePrincipal } from "../../middleware/principal";
import type { Composer, ComposeFailure, ComposeStats } from "./composer";
import { ComposeError } from "./composer";

interface ComposeRouteOptions {
  /** Null when the server has no Anthropic API key: the route then answers 404. */
  composer: Composer | null;
  /** Counts compose prompts in daily windows. */
  quotaLimiter: RateLimiter;
  promptsPerDay: number;
  logger: Logger;
}

/** The key a user's compose prompts count under, shared by their session and their API keys. */
function composeQuotaKey(userId: string) {
  return `${QUOTA_KEY_PREFIX}compose:${userId}`;
}

const FAILURE_ERRORS: Record<ComposeFailure, () => AppError> = {
  invalid: () =>
    new ServiceUnavailableError(
      "Could not compose a valid pipeline from that description. Try describing the job differently.",
      COMPOSE_ERROR_CODES.failed,
    ),
  refused: () =>
    new ServiceUnavailableError("That description cannot be composed into a pipeline.", COMPOSE_ERROR_CODES.failed),
  unavailable: () =>
    new ServiceUnavailableError(
      "Composing is unavailable right now. Try again in a few minutes.",
      COMPOSE_ERROR_CODES.unavailable,
    ),
};

/** Opens the pipeline sent along with the format's parser, the way the app opens a `.hexlode` file. */
function openCurrentPipeline(file: unknown): NamedPipeline {
  let named: NamedPipeline;
  try {
    named = importPipelineFile(JSON.stringify(file));
  } catch (error) {
    if (error instanceof PipelineFileError)
      throw new BadRequestError(error.message, COMPOSE_ERROR_CODES.invalidPipeline);
    throw error;
  }
  const usesCustomNodes =
    named.pipeline.nodes.some((node) => isCustomNodeType(node.type)) || (named.requires?.customNodes.length ?? 0) > 0;
  if (usesCustomNodes) {
    throw new BadRequestError("Pipelines with custom nodes cannot be composed.", COMPOSE_ERROR_CODES.customNodes);
  }
  return named;
}

function statsFields(stats: ComposeStats): LogFields {
  return {
    attempts: stats.attempts,
    invalidAnswers: stats.invalidAnswers,
    inputTokens: stats.inputTokens,
    outputTokens: stats.outputTokens,
    cacheReadTokens: stats.cacheReadTokens,
    cacheWriteTokens: stats.cacheWriteTokens,
  };
}

export function createComposeRoutes({ composer, quotaLimiter, promptsPerDay, logger }: ComposeRouteOptions) {
  const requireComposer = createMiddleware<AppEnv>(async (_c, next) => {
    if (!composer) throw new NotFoundError("Route");
    await next();
  });
  const route = implementRoute(composePipelineRoute, [requireComposer, requireCaller] as const);

  return createRouter().openapiRoutes([
    defineRoute(route, async (c) => {
      if (!composer) throw new NotFoundError("Route");
      const caller = requirePrincipal(c.get("principal"));
      const body = c.req.valid("json");
      const current = body.pipeline ? openCurrentPipeline(body.pipeline) : null;

      const quota = await quotaLimiter(composeQuotaKey(caller.userId), promptsPerDay);
      if (!quota.allowed) {
        throw new TooManyRequestsError(
          quota.resetSeconds,
          COMPOSE_ERROR_CODES.quotaExceeded,
          `You have used today's ${promptsPerDay} compose prompts`,
        );
      }

      const startedAt = performance.now();
      const logged = (outcome: string, fields: LogFields) =>
        logger.info("compose", {
          requestId: c.get("requestId"),
          caller: caller.kind,
          outcome,
          promptLength: body.prompt.length,
          currentNodes: current?.pipeline.nodes.length ?? 0,
          durationMs: Math.round(performance.now() - startedAt),
          ...fields,
        });
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(COMPOSE_DEADLINE_MS)]);

      try {
        const result = await composer.compose({ prompt: body.prompt, current }, signal);
        logged("composed", { ...statsFields(result.stats), nodes: result.file.pipeline.nodes.length });
        return c.json(ComposeResponseSchema.parse({ pipeline: result.file, summary: result.summary }), 200);
      } catch (error) {
        if (!(error instanceof ComposeError)) throw error;
        logged(error.failure, { ...statsFields(error.stats), upstreamStatus: error.upstreamStatus });
        throw FAILURE_ERRORS[error.failure]();
      }
    }),
  ]);
}
