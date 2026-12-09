import { z } from "../lib/zod";

import { HubPipelineFileSchema } from "./pipeline-file";
import { HubPipelineSlugSchema, HubPipelineVisibilitySchema } from "./hub-pipelines.validators";

const timestampSchema = z.iso.datetime({ offset: true });

export const HubAuthorSchema = z
  .object({ id: z.string(), name: z.string() })
  .strict()
  .openapi("HubAuthor", { description: "The public face of a user: their id and display name, nothing else." });

export const HubPipelineSummarySchema = z
  .object({
    id: z.uuid(),
    slug: HubPipelineSlugSchema,
    title: z.string(),
    description: z.string(),
    visibility: HubPipelineVisibilitySchema,
    isTool: z.boolean().openapi({ description: "Whether the pipeline file has a `tool` block." }),
    nodeCount: z.number().int().nonnegative().openapi({ description: "How many nodes the pipeline file has." }),
    starCount: z.number().int().nonnegative(),
    owner: HubAuthorSchema,
    forkedFrom: HubPipelineSlugSchema.nullable().openapi({
      description:
        "The slug of the pipeline this one was forked from, while that one is public and not archived, or to its owner.",
    }),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .strict()
  .openapi("HubPipelineSummary");

export const HubPipelineSchema = HubPipelineSummarySchema.extend({
  pipeline: HubPipelineFileSchema,
  starredByMe: z.boolean(),
  archivedAt: timestampSchema.nullable(),
})
  .strict()
  .openapi("HubPipeline");

export const HubPipelinePageSchema = z
  .object({
    items: z.array(HubPipelineSummarySchema),
    nextCursor: z.string().nullable(),
  })
  .strict()
  .openapi("HubPipelinePage");

export const HubPipelineStarSchema = z
  .object({ starred: z.boolean(), starCount: z.number().int().nonnegative() })
  .strict()
  .openapi("HubPipelineStar");

export type HubAuthor = z.infer<typeof HubAuthorSchema>;
export type HubPipelineSummary = z.infer<typeof HubPipelineSummarySchema>;
export type HubPipeline = z.infer<typeof HubPipelineSchema>;
export type HubPipelinePage = z.infer<typeof HubPipelinePageSchema>;
export type HubPipelineStar = z.infer<typeof HubPipelineStarSchema>;
