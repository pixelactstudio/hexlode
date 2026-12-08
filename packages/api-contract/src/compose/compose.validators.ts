import { z } from "@hono/zod-openapi";

import { PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION, pipelineFileSchema } from "@hexlode/format";

import { COMPOSE_PIPELINE_MAX_BYTES, COMPOSE_PIPELINE_MAX_NODES, COMPOSE_PROMPT_MAX_LENGTH } from "./compose.constants";

function serializedByteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

/**
 * The pipeline to change, as its `.hexlode` file of any version the format reads. This checks the
 * shape and the size; the API then opens it with the format's parser, which migrates it and checks
 * node types, settings and connections.
 */
export const ComposeCurrentPipelineSchema = pipelineFileSchema
  .extend({
    format: z.literal(PIPELINE_FILE_FORMAT),
    version: z.number().int().min(1).max(PIPELINE_FILE_VERSION),
  })
  .superRefine((file, ctx) => {
    if (file.pipeline.nodes.length > COMPOSE_PIPELINE_MAX_NODES) {
      ctx.addIssue({
        code: "custom",
        path: ["pipeline", "nodes"],
        message: `A pipeline to change has at most ${COMPOSE_PIPELINE_MAX_NODES} nodes`,
      });
    }
    if (serializedByteLength(file) > COMPOSE_PIPELINE_MAX_BYTES) {
      ctx.addIssue({
        code: "custom",
        path: [],
        message: `A pipeline to change is at most ${COMPOSE_PIPELINE_MAX_BYTES} bytes`,
      });
    }
  });

export const ComposeBodySchema = z
  .object({
    prompt: z.string().trim().min(1).max(COMPOSE_PROMPT_MAX_LENGTH).openapi({
      description: "What the pipeline should do, or how to change the current one, in the caller's words.",
      example: "Resize to 1600 pixels on the longest edge, convert to WebP and zip the results.",
    }),
    pipeline: ComposeCurrentPipelineSchema.optional().describe(
      "The `.hexlode` pipeline file to change. Leave it out to compose a new pipeline.",
    ),
  })
  .strict()
  .openapi("ComposeBody");

export type ComposeBody = z.infer<typeof ComposeBodySchema>;
