import type { HubPipeline, HubPipelineSummary } from "@hexlode/api-contract/hub/hub-pipelines.responses";
import { HubPipelineSchema, HubPipelineSummarySchema } from "@hexlode/api-contract/hub/hub-pipelines.responses";

import type { HubPipelineDetailRow, HubPipelineSummaryRow } from "./hub-pipelines.queries";

/** The parent of a fork is named only while the caller could still open it. */
function forkedFromOf(row: HubPipelineSummaryRow, callerId: string | null): string | null {
  if (!row.parentSlug) return null;
  const parentReadable = row.parentArchivedAt === null || row.parentOwnerId === callerId;
  return parentReadable ? row.parentSlug : null;
}

function summaryFields(row: HubPipelineSummaryRow, callerId: string | null) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    isTool: row.isTool,
    nodeCount: row.nodeCount,
    starCount: row.starCount,
    owner: { id: row.ownerId, name: row.ownerName },
    forkedFrom: forkedFromOf(row, callerId),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function presentPipelineSummary(row: HubPipelineSummaryRow, callerId: string | null): HubPipelineSummary {
  return HubPipelineSummarySchema.parse(summaryFields(row, callerId));
}

export function presentPipeline(row: HubPipelineDetailRow, callerId: string | null): HubPipeline {
  return HubPipelineSchema.parse({
    ...summaryFields(row, callerId),
    pipeline: row.pipeline,
    starredByMe: row.starredByMe,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  });
}
