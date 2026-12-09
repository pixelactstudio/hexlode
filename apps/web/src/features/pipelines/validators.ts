import { z } from "zod";
import { MAX_PIPELINE_NAME_LENGTH, pipelineSchema, requiresSchema, toolSchema } from "@hexlode/format";

export const savedPipelinesSchema = z.array(
  z.object({
    id: z.string().min(1),
    name: z.string().max(MAX_PIPELINE_NAME_LENGTH),
    createdAt: z.number(),
    updatedAt: z.number(),
    runs: z.number().int().nonnegative().optional(),
    pipeline: pipelineSchema,
    // Kept from the .hexlode file or link the pipeline came from, so saving it again loses nothing.
    tool: toolSchema.optional(),
    requires: requiresSchema.optional(),
  }),
);

export const studioDraftSchema = z.object({
  name: z.string().max(MAX_PIPELINE_NAME_LENGTH),
  savedId: z.string().min(1).nullable(),
  pipeline: pipelineSchema,
  tool: toolSchema.optional(),
  requires: requiresSchema.optional(),
  dirty: z.boolean().optional(),
});

export const recoverableDraftSchema = studioDraftSchema.extend({
  updatedAt: z.number().int().nonnegative(),
  tabId: z.string().min(1),
});
