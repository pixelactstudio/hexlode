import { z } from "@hono/zod-openapi";

import {
  MAX_PIPELINE_NAME_LENGTH,
  PIPELINE_FILE_FORMAT,
  PIPELINE_FILE_VERSION,
  pipelineSchema,
  toolSchema,
} from "@hexlode/format";

import { COMPOSE_SUMMARY_MAX_LENGTH } from "./compose.constants";

/**
 * A composed pipeline: a `.hexlode` file of the current version that the format's parser opens as it
 * is. It uses built-in nodes only, so it never carries `requires`; it may pin settings as a tool.
 */
export const ComposedPipelineFileSchema = z
  .object({
    format: z.literal(PIPELINE_FILE_FORMAT),
    version: z.literal(PIPELINE_FILE_VERSION),
    name: z.string().min(1).max(MAX_PIPELINE_NAME_LENGTH),
    pipeline: pipelineSchema,
    tool: toolSchema.optional(),
  })
  .strict()
  .openapi("ComposedPipelineFile", {
    description:
      "A `.hexlode` pipeline file of the current version, checked with the format's parser: known node types, valid settings, connections between ports that exist and item types that fit.",
  });

export const ComposeResponseSchema = z
  .object({
    pipeline: ComposedPipelineFileSchema,
    summary: z.string().min(1).max(COMPOSE_SUMMARY_MAX_LENGTH).openapi({
      description: "What the pipeline does, or what changed in the pipeline that was sent, in a sentence or two.",
    }),
  })
  .strict()
  .openapi("ComposeResponse");

export type ComposedPipelineFile = z.infer<typeof ComposedPipelineFileSchema>;
export type ComposeResponse = z.infer<typeof ComposeResponseSchema>;
