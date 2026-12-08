import { PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION, pipelineFileSchema } from "@hexlode/format";

import { z } from "../lib/zod";

import { PIPELINE_FILE_MAX_BYTES } from "../constants";

/*
 * The `.hexlode` pipeline file as the Hub takes and returns it: the same file the Studio writes, read
 * with the schema from `@hexlode/format`. The schema checks the shape and the size; the API then
 * migrates the file to the current version and checks it against the node catalogue with the same
 * parser the app and the CLI use, so node types, settings, connections, pins and custom nodes are
 * checked there.
 */

function serializedByteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

const TOO_LARGE_MESSAGE = `A pipeline file is at most ${PIPELINE_FILE_MAX_BYTES} bytes`;

function isTooLarge(file: unknown) {
  return serializedByteLength(file) > PIPELINE_FILE_MAX_BYTES;
}

/** A pipeline file of any version the format can still migrate, as a client sends it. */
export const PipelineFileSchema = pipelineFileSchema
  .extend({
    format: z.literal(PIPELINE_FILE_FORMAT),
    version: z.number().int().min(1).max(PIPELINE_FILE_VERSION),
  })
  .strict()
  .superRefine((file, ctx) => {
    if (isTooLarge(file)) ctx.addIssue({ code: "custom", path: [], message: TOO_LARGE_MESSAGE });
  })
  .openapi("PipelineFile", {
    description:
      "A `.hexlode` pipeline file, version 1 or later. The API migrates it to the current version and checks its node types, settings, connections, tool pins and custom nodes before it stores it.",
  });

/** A pipeline file as the Hub stores and returns it: always the current version. */
export const HubPipelineFileSchema = pipelineFileSchema
  .extend({
    format: z.literal(PIPELINE_FILE_FORMAT),
    version: z.literal(PIPELINE_FILE_VERSION),
  })
  .strict()
  .superRefine((file, ctx) => {
    if (isTooLarge(file)) ctx.addIssue({ code: "custom", path: [], message: TOO_LARGE_MESSAGE });
  })
  .openapi("HubPipelineFile", {
    description: `A \`.hexlode\` pipeline file of version ${PIPELINE_FILE_VERSION}, with its \`tool\` and \`requires\` blocks when it has them.`,
  });

export type PipelineFile = z.infer<typeof PipelineFileSchema>;
export type HubPipelineFile = z.infer<typeof HubPipelineFileSchema>;
