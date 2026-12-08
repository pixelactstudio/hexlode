import { z } from "@hono/zod-openapi";

import {
  CURSOR_MAX_LENGTH,
  HUB_PIPELINE_DESCRIPTION_MAX_LENGTH,
  HUB_PIPELINE_SCOPES,
  HUB_PIPELINE_SLUG_MAX_LENGTH,
  HUB_PIPELINE_SLUG_PATTERN,
  HUB_PIPELINE_SORTS,
  HUB_PIPELINE_TITLE_MAX_LENGTH,
  HUB_PIPELINE_VISIBILITIES,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  SEARCH_QUERY_MAX_LENGTH,
} from "../constants";
import { PipelineFileSchema } from "./pipeline-file";

export const HubPipelineVisibilitySchema = z.enum(HUB_PIPELINE_VISIBILITIES).openapi("HubPipelineVisibility", {
  description: "`public` pipelines are listed and searchable. `unlisted` pipelines open only by their link.",
});

export const HubPipelineSlugSchema = z
  .string()
  .min(1)
  .max(HUB_PIPELINE_SLUG_MAX_LENGTH)
  .regex(HUB_PIPELINE_SLUG_PATTERN)
  .openapi({ example: "sharpen-and-shrink-x7k2p9" });

export const HubPipelineSlugParamsSchema = z
  .object({ slug: HubPipelineSlugSchema.openapi({ param: { name: "slug", in: "path" } }) })
  .strict();

const titleSchema = z.string().trim().min(1).max(HUB_PIPELINE_TITLE_MAX_LENGTH);
const descriptionSchema = z.string().trim().max(HUB_PIPELINE_DESCRIPTION_MAX_LENGTH);

export const HubPipelineListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(SEARCH_QUERY_MAX_LENGTH).optional().openapi({
      description: "Words to find in titles and descriptions.",
    }),
    sort: z.enum(HUB_PIPELINE_SORTS).default("recent").openapi({
      description: "`stars` puts the most starred first; `recent` the newest first.",
    }),
    scope: z.enum(HUB_PIPELINE_SCOPES).default("public").openapi({
      description: "`public` lists everyone's public pipelines; `mine` lists the caller's own, archived ones included.",
    }),
    cursor: z.string().min(1).max(CURSOR_MAX_LENGTH).optional().openapi({
      description: "The `nextCursor` of the previous page.",
    }),
    limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  })
  .strict();

export const CreateHubPipelineBodySchema = z
  .object({
    title: titleSchema,
    description: descriptionSchema.default(""),
    visibility: HubPipelineVisibilitySchema.default("public"),
    pipeline: PipelineFileSchema,
  })
  .strict()
  .openapi("CreateHubPipelineBody");

export const UpdateHubPipelineBodySchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    visibility: HubPipelineVisibilitySchema.optional(),
    pipeline: PipelineFileSchema.optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Send at least one field to change",
  })
  .openapi("UpdateHubPipelineBody");

export const ForkHubPipelineBodySchema = z
  .object({
    title: titleSchema.optional(),
    visibility: HubPipelineVisibilitySchema.default("unlisted"),
  })
  .strict()
  .openapi("ForkHubPipelineBody");

export type HubPipelineVisibility = z.infer<typeof HubPipelineVisibilitySchema>;
export type HubPipelineListQuery = z.infer<typeof HubPipelineListQuerySchema>;
export type CreateHubPipelineBody = z.infer<typeof CreateHubPipelineBodySchema>;
export type UpdateHubPipelineBody = z.infer<typeof UpdateHubPipelineBodySchema>;
export type ForkHubPipelineBody = z.infer<typeof ForkHubPipelineBodySchema>;
