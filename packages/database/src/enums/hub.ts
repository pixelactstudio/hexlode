/** Who can read a Hub pipeline: `public` is listed and searchable, `unlisted` opens only by its link. */
export const HUB_PIPELINE_VISIBILITIES = ["public", "unlisted"] as const;

export type HubPipelineVisibility = (typeof HUB_PIPELINE_VISIBILITIES)[number];
