/**
 * Describe, the Studio's side of Say it: what to send to the API's compose route, how its answer
 * opens as a pipeline, and what each failure means for the person. Plain TypeScript.
 */
import {
  COMPOSE_ERROR_CODES,
  COMPOSE_PIPELINE_MAX_BYTES,
  COMPOSE_PIPELINE_MAX_NODES,
  type ComposeResponse,
} from "@hexlode/api-contract/client";
import type { NodeRegistry } from "@hexlode/core/engine";
import {
  importPipelineFile,
  isCustomNodeType,
  type NamedPipeline,
  PipelineFileError,
  pipelineFileData,
} from "@hexlode/format";

import { CLIENT_ERROR_CODES } from "#/features/api/constants";
import { toApiError } from "#/features/api/errors";

/** What went wrong with a Describe request, for the box to show. */
type DescribeFailureKind = "signed_out" | "quota" | "unavailable" | "invalid" | "failed" | "cancelled";

export interface DescribeFailure {
  kind: DescribeFailureKind;
  message: string;
}

/** A pipeline Describe can change, or why it cannot be sent. */
type DescribeRequestPipeline =
  | { ok: true; pipeline: NamedPipeline | undefined }
  | { ok: false; failure: DescribeFailure };

/**
 * The pipeline to send along: none when the canvas is empty, so the API composes a new one.
 * Pipelines over the API's limits, or with custom nodes, are refused here instead of by the API.
 */
export function describeRequestPipeline(named: NamedPipeline): DescribeRequestPipeline {
  if (named.pipeline.nodes.length === 0) return { ok: true, pipeline: undefined };
  const customNodes =
    named.pipeline.nodes.some((node) => isCustomNodeType(node.type)) || (named.requires?.customNodes.length ?? 0) > 0;
  if (customNodes) {
    return {
      ok: false,
      failure: {
        kind: "invalid",
        message: "Describe works with built-in nodes only. Remove the custom nodes, or start a new pipeline.",
      },
    };
  }
  const bytes = new TextEncoder().encode(JSON.stringify(pipelineFileData(named))).byteLength;
  if (named.pipeline.nodes.length > COMPOSE_PIPELINE_MAX_NODES || bytes > COMPOSE_PIPELINE_MAX_BYTES) {
    return {
      ok: false,
      failure: {
        kind: "invalid",
        message: `Describe changes pipelines of up to ${COMPOSE_PIPELINE_MAX_NODES} nodes and ${COMPOSE_PIPELINE_MAX_BYTES / 1024} KB. A watermark logo is the usual cause; start a new pipeline to describe it from scratch.`,
      },
    };
  }
  return { ok: true, pipeline: named };
}

/**
 * The composed pipeline as the Studio's own, checked against this app's nodes like an imported
 * file. Throws a PipelineFileError when this version of the app cannot open it.
 */
export function openComposed(answer: ComposeResponse, registry: NodeRegistry): NamedPipeline {
  return importPipelineFile(JSON.stringify(answer.pipeline), registry);
}

/** How long until a wait is over, in words: "in a minute", "in 20 minutes", "in about 3 hours". */
export function describeWait(seconds: number | null): string {
  if (seconds === null) return "tomorrow";
  if (seconds < 90) return "in a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `in ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return `in about ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** A failed Describe request as the box shows it. */
export function describeFailure(reason: unknown): DescribeFailure {
  if (reason instanceof PipelineFileError) {
    return {
      kind: "failed",
      message: `This version of Hexlode cannot open the composed pipeline: ${reason.message} Reload the page and try again.`,
    };
  }
  const error = toApiError(reason);
  if (error.code === CLIENT_ERROR_CODES.aborted) return { kind: "cancelled", message: "Cancelled." };
  if (error.status === 401) return { kind: "signed_out", message: "Sign in to describe pipelines." };
  if (error.status === 429) {
    return {
      kind: "quota",
      message: `You have used today's Describe prompts. More are available ${describeWait(error.retryAfterSeconds)}.`,
    };
  }
  if (error.status === 404) {
    return { kind: "unavailable", message: "Describe is not set up on this server." };
  }
  if (error.status === 503 && error.code !== COMPOSE_ERROR_CODES.failed) {
    return { kind: "unavailable", message: error.message };
  }
  if (error.status === 400 || error.status === 413) return { kind: "invalid", message: error.message };
  return { kind: "failed", message: error.message };
}
