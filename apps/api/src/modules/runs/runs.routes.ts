import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createMiddleware } from "hono/factory";

import { RUN_ERROR_CODES, RUN_MAX_PIXELS, RUN_TIMEOUT_MS } from "@hexlode/api-contract/runs/runs.constants";
import { runsCreateRoute } from "@hexlode/api-contract/runs/runs.contract";
import type { Database } from "@hexlode/database/client";

import { RUN_JOBS, RUN_MEMORY_BYTES, RUNS_BUSY_RETRY_AFTER_SECONDS, RUNS_FORM_MAX_PARTS } from "../../constants";
import { AppError, NotFoundError, TooManyRequestsError } from "../../lib/errors";
import type { AppEnv } from "../../lib/hono";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import type { Logger } from "../../lib/logger";
import { describeError } from "../../lib/logger";
import type { RateLimiter } from "../../lib/rate-limit";
import { limitFormParts } from "../../middleware/form-parts";
import { requireCaller, requirePrincipal } from "../../middleware/principal";
import { findNodeHashes, findNodeModules } from "../hub-nodes/hub-nodes.queries";
import type { NativeCustomNode, NativeEngine, NativeErrorCode, NativeRunResult } from "./native-engine";
import { nativeRefusalOf } from "./native-engine";
import { runArchive, runReportOf } from "./run-archive";
import type { RunCustomNode } from "./run-input";
import { checkRunFiles, readPipelineText, readRunPipeline } from "./run-input";
import type { RunPool } from "./run-pool";
import { createRunPool } from "./run-pool";

export interface RunsSettings {
  /** Off unless `HEXLODE_RUNS_ENABLED=true`: the route then answers 404. */
  enabled: boolean;
  /** Runs one process works on at once. */
  maxConcurrent: number;
  /** Runs one caller may have in progress at once. */
  maxConcurrentPerCaller: number;
  /** Runs one caller may start per hour. */
  perCallerPerHour: number;
  /** Loads the native engine when the first run needs it; null while it is missing. */
  loadEngine: () => NativeEngine | null;
}

interface RunRoutesOptions {
  settings: RunsSettings;
  /** Holds the custom node modules pipelines name, in the Hub's table. */
  database: Database;
  /** Counts runs in hourly windows. */
  limiter: RateLimiter;
  logger: Logger;
}

const ZIP_FILE_NAME = "hexlode-run.zip";

/** How each binding refusal reaches the caller. Refusals that mean a bug here answer a bare 500. */
const REFUSALS: Record<NativeErrorCode, { status: ContentfulStatusCode; code: string } | null> = {
  invalid_pipeline: { status: 400, code: "INVALID_PIPELINE" },
  unsupported_nodes: { status: 400, code: RUN_ERROR_CODES.unsupportedNodes },
  custom_node_missing: { status: 400, code: RUN_ERROR_CODES.customNodeNotFound },
  invalid_custom_node: { status: 400, code: RUN_ERROR_CODES.invalidCustomNode },
  invalid_custom_nodes: null,
  no_files: { status: 400, code: "NO_FILES" },
  too_many_files: { status: 400, code: "TOO_MANY_FILES" },
  invalid_file_name: { status: 400, code: "INVALID_FILE_NAME" },
  invalid_file: { status: 400, code: "INVALID_FILE" },
  file_too_large: { status: 413, code: "FILE_TOO_LARGE" },
  input_too_large: { status: 413, code: "INPUT_TOO_LARGE" },
  image_too_large: { status: 413, code: "IMAGE_TOO_LARGE" },
  output_too_large: { status: 413, code: "OUTPUT_TOO_LARGE" },
  invalid_options: null,
  internal: null,
};

/** The custom nodes the Hub does not hold, refused before a run slot is taken. */
function customNodesNotFound(missing: RunCustomNode[]) {
  return new AppError(
    400,
    RUN_ERROR_CODES.customNodeNotFound,
    "The Hub does not have some custom nodes of this pipeline",
    {
      customNodes: missing,
    },
  );
}

/** Details for a binding refusal: the node types it lists, or the host's code it starts with. */
function refusalDetails(code: NativeErrorCode, message: string) {
  if (code === "unsupported_nodes") return { details: { nodeTypes: message.split(", ") }, message };
  if (code === "invalid_custom_node") {
    const match = /^([a-z_]+): ([\s\S]+)$/.exec(message);
    if (match?.[1] && match[2]) return { details: { code: match[1] }, message: match[2] };
  }
  return { details: undefined, message };
}

function runFailed() {
  return new AppError(500, "RUN_FAILED", "The run failed");
}

function requireRunsEnabled(enabled: boolean) {
  return createMiddleware<AppEnv>(async (_c, next) => {
    if (!enabled) throw new NotFoundError("Route");
    await next();
  });
}

/**
 * The key a user's runs count and hold slots under, the same for their session and every API key,
 * so more keys buy no more runs.
 */
function runCallerKey(userId: string) {
  return `user:${userId}`;
}

/** Counts every run a user starts in an hourly window, on top of the per-minute request limit. */
function limitRunsPerHour(limiter: RateLimiter, perHour: number) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const caller = requirePrincipal(c.get("principal"));
    const decision = await limiter(`runs:${runCallerKey(caller.userId)}`, perHour);
    if (!decision.allowed) throw new TooManyRequestsError(decision.resetSeconds);
    await next();
  });
}

const CONTENT_LENGTH_PATTERN = /^\d+$/;

/**
 * Holds a run slot from before the body is read until the answer is ready, so a full pool refuses
 * a run before it costs anything. The body must state its length; the body limit has already
 * refused one over `RUNS_BODY_MAX_BYTES`.
 */
function holdRunSlot(pool: RunPool) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const length = c.req.header("content-length")?.trim();
    if (!length || !CONTENT_LENGTH_PATTERN.test(length)) {
      throw new AppError(411, "LENGTH_REQUIRED", "Send the run with a Content-Length header");
    }
    const caller = requirePrincipal(c.get("principal"));
    const slot = pool.tryAcquire(runCallerKey(caller.userId));
    if (slot.kind === "caller-busy") {
      c.header("Retry-After", String(RUNS_BUSY_RETRY_AFTER_SECONDS));
      throw new AppError(429, "RUN_IN_PROGRESS", "Wait for your run in progress to finish");
    }
    if (slot.kind === "busy") {
      c.header("Retry-After", String(RUNS_BUSY_RETRY_AFTER_SECONDS));
      throw new AppError(503, "RUNS_BUSY", "Every run slot is taken; try again shortly");
    }
    try {
      await next();
    } finally {
      slot.release();
    }
  });
}

export function createRunRoutes({ settings, database, limiter, logger }: RunRoutesOptions) {
  const pool = createRunPool({
    maxConcurrent: settings.maxConcurrent,
    maxConcurrentPerCaller: settings.maxConcurrentPerCaller,
  });
  const route = implementRoute(runsCreateRoute, [
    requireRunsEnabled(settings.enabled),
    requireCaller,
    limitRunsPerHour(limiter, settings.perCallerPerHour),
    holdRunSlot(pool),
    limitFormParts(RUNS_FORM_MAX_PARTS),
  ] as const);

  return createRouter().openapiRoutes([
    defineRoute(route, async (c) => {
      const form = c.req.valid("form");
      const files = Array.isArray(form.files) ? form.files : [form.files];
      checkRunFiles(files);
      const pipelineText = await readPipelineText(form.pipeline);
      const { nodeTypes, customNodes } = readRunPipeline(pipelineText);

      const engine = settings.loadEngine();
      if (!engine) throw new AppError(503, "RUNS_UNAVAILABLE", "Server runs are not available right now");
      const unsupported = nodeTypes.filter((nodeType) => !engine.nodeTypes.has(nodeType));
      if (unsupported.length > 0) {
        throw new AppError(400, "UNSUPPORTED_NODES", "The native engine does not run some nodes of this pipeline", {
          nodeTypes: unsupported,
        });
      }
      const hashes = customNodes.map((node) => node.sha256);
      const held = await findNodeHashes(database, hashes);
      const missing = customNodes.filter((node) => !held.has(node.sha256));
      if (missing.length > 0) throw customNodesNotFound(missing);

      const started = performance.now();
      const inputBytes = files.reduce((sum, file) => sum + file.size, 0);
      let result: NativeRunResult;
      try {
        const nativeFiles = await Promise.all(
          files.map(async (file) => ({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) })),
        );
        // A node deleted since the check above is missing here, and the binding refuses the run.
        const modules: NativeCustomNode[] = (await findNodeModules(database, hashes)).map((row) => ({
          sha256: row.sha256,
          bytes: Buffer.from(row.module),
        }));
        result = await engine.run(
          pipelineText,
          nativeFiles,
          {
            jobs: RUN_JOBS,
            memoryBytes: RUN_MEMORY_BYTES,
            timeoutMs: RUN_TIMEOUT_MS,
            maxPixels: RUN_MAX_PIXELS,
          },
          modules,
        );
      } catch (error) {
        const refusal = nativeRefusalOf(error);
        const mapped = refusal ? REFUSALS[refusal.code] : null;
        logger.info("run_refused", { reason: refusal?.code ?? "unexpected", files: files.length, inputBytes });
        if (refusal && mapped) {
          const { details, message } = refusalDetails(refusal.code, refusal.message);
          throw new AppError(mapped.status, mapped.code, message, details);
        }
        logger.error("run_failed", { reason: refusal?.code ?? "unexpected", ...describeError(error) });
        throw runFailed();
      }

      const outputBytes = result.outputs.reduce((sum, output) => sum + output.bytes.byteLength, 0);
      logger.info("run_finished", {
        status: result.status,
        files: files.length,
        inputBytes,
        outputs: result.outputs.length,
        outputBytes,
        failures: result.failures.length,
        warnings: result.warnings.length,
        engineMs: Math.round(result.elapsedMs),
        totalMs: Math.round(performance.now() - started),
      });
      if (result.status === "timed-out") {
        throw new AppError(503, "RUN_TIMED_OUT", `The run took longer than ${RUN_TIMEOUT_MS / 1000} seconds`);
      }
      if (result.status !== "complete") throw runFailed();

      const report = runReportOf(result, files.length);
      c.header("Content-Type", "application/zip");
      c.header("Content-Disposition", `attachment; filename="${ZIP_FILE_NAME}"`);
      c.header("Cache-Control", "no-store");
      return c.body(runArchive(result, report), 200);
    }),
  ]);
}
