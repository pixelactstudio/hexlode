import type { HubPipeline, HubPipelineSummary } from "@hexlode/api-contract/client";

import { toHubPipelineFile } from "#/features/hub/hub-pipeline-file";
import { TEMPLATES } from "#/features/pipelines/templates";
import type { NamedPipeline } from "@hexlode/format";

const CREATED = "2026-11-02T10:00:00.000Z";

/** The web-ready-photos template as a named pipeline: six nodes in a line. */
export function webReadyPhotos(): NamedPipeline {
  const template = TEMPLATES.find((candidate) => candidate.id === "web-ready-photos");
  if (!template) throw new Error("The web-ready-photos template is missing");
  return { name: template.name, pipeline: template.pipeline };
}

/** A pipeline as the Hub lists it. `index` keeps ids and slugs apart. */
export function hubSummary(index: number, overrides: Partial<HubPipelineSummary> = {}): HubPipelineSummary {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    slug: `pipeline-${index}`,
    title: `Pipeline ${index}`,
    description: `Does thing ${index}`,
    visibility: "public",
    isTool: false,
    nodeCount: 6,
    starCount: index,
    owner: { id: "user-1", name: "Ada" },
    forkedFrom: null,
    createdAt: CREATED,
    updatedAt: CREATED,
    ...overrides,
  };
}

/** A whole Hub pipeline, built from the web-ready-photos template. */
export function hubPipeline(overrides: Partial<HubPipeline> = {}): HubPipeline {
  return {
    ...hubSummary(1),
    pipeline: toHubPipelineFile(webReadyPhotos()),
    starredByMe: false,
    archivedAt: null,
    ...overrides,
  };
}
