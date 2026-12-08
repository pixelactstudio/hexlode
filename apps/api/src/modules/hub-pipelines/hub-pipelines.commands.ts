import type { PipelineFile } from "@hexlode/api-contract/hub/pipeline-file";
import type {
  ForkHubPipelineBody,
  HubPipelineVisibility,
  UpdateHubPipelineBody,
} from "@hexlode/api-contract/hub/hub-pipelines.validators";
import { and, eq, isNull, sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { hubPipeline, hubStar } from "@hexlode/database/schema";

import { SLUG_CREATE_ATTEMPTS } from "../../constants";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../../lib/errors";
import type { PipelineAccessRow } from "./hub-pipelines.queries";
import { findReadablePipeline } from "./hub-pipelines.queries";
import { createSlug } from "./slug";

export interface NewPipeline {
  ownerId: string;
  title: string;
  description: string;
  visibility: HubPipelineVisibility;
  pipeline: PipelineFile | Record<string, unknown>;
  forkOf?: string;
}

function toolOf(pipeline: PipelineFile | Record<string, unknown>): Record<string, unknown> | null {
  const tool = (pipeline as { tool?: unknown }).tool;
  return tool !== null && typeof tool === "object" ? (tool as Record<string, unknown>) : null;
}

/** Inserts a pipeline under a fresh slug, retrying on the rare suffix collision. Returns its id. */
export async function insertPipeline(database: Database, values: NewPipeline): Promise<string> {
  for (let attempt = 0; attempt < SLUG_CREATE_ATTEMPTS; attempt += 1) {
    const [row] = await database
      .insert(hubPipeline)
      .values({
        slug: createSlug(values.title),
        ownerId: values.ownerId,
        title: values.title,
        description: values.description,
        visibility: values.visibility,
        pipeline: values.pipeline as Record<string, unknown>,
        tool: toolOf(values.pipeline),
        forkOf: values.forkOf ?? null,
      })
      .onConflictDoNothing({ target: hubPipeline.slug })
      .returning({ id: hubPipeline.id });
    if (row) return row.id;
  }
  throw new AppError(500, "SLUG_EXHAUSTED", "Could not create a unique link for the pipeline");
}

/**
 * The pipeline a write targets, checked at the boundary: missing or not visible answers 404, visible
 * but someone else's answers 403, and an archived pipeline no longer takes changes.
 */
async function requireOwnedPipeline(database: Database, slug: string, callerId: string): Promise<PipelineAccessRow> {
  const row = await findReadablePipeline(database, slug, callerId);
  if (!row) throw new NotFoundError("Pipeline");
  if (row.ownerId !== callerId) throw new ForbiddenError("Only the owner can change this pipeline");
  if (row.archivedAt !== null) throw new ConflictError("PIPELINE_ARCHIVED", "The pipeline is archived");
  return row;
}

export async function updatePipeline(database: Database, slug: string, callerId: string, body: UpdateHubPipelineBody) {
  const row = await requireOwnedPipeline(database, slug, callerId);
  await database
    .update(hubPipeline)
    .set({
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
      ...(body.pipeline !== undefined ? { pipeline: body.pipeline as Record<string, unknown>, tool: toolOf(body.pipeline) } : {}),
      updatedAt: sql`now()`,
    })
    .where(and(eq(hubPipeline.id, row.id), eq(hubPipeline.ownerId, callerId)));
  return row.id;
}

export async function archivePipeline(database: Database, slug: string, callerId: string) {
  const row = await requireOwnedPipeline(database, slug, callerId);
  await database
    .update(hubPipeline)
    .set({ archivedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(hubPipeline.id, row.id), eq(hubPipeline.ownerId, callerId), isNull(hubPipeline.archivedAt)));
  return row.id;
}

async function requireStarrablePipeline(database: Database, slug: string, callerId: string) {
  const row = await findReadablePipeline(database, slug, callerId);
  if (!row) throw new NotFoundError("Pipeline");
  if (row.archivedAt !== null) throw new ConflictError("PIPELINE_ARCHIVED", "The pipeline is archived");
  return row;
}

export interface StarState {
  starred: boolean;
  starCount: number;
}

/** Adds the caller's star and the count in one transaction, so the count always matches the rows. */
export async function starPipeline(database: Database, slug: string, callerId: string): Promise<StarState> {
  const row = await requireStarrablePipeline(database, slug, callerId);
  return database.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(hubStar)
      .values({ userId: callerId, pipelineId: row.id })
      .onConflictDoNothing()
      .returning({ pipelineId: hubStar.pipelineId });
    if (!inserted) throw new ConflictError("ALREADY_STARRED", "You have already starred this pipeline");
    const [updated] = await tx
      .update(hubPipeline)
      .set({ starCount: sql`${hubPipeline.starCount} + 1` })
      .where(eq(hubPipeline.id, row.id))
      .returning({ starCount: hubPipeline.starCount });
    if (!updated) throw new NotFoundError("Pipeline");
    return { starred: true, starCount: updated.starCount };
  });
}

export async function unstarPipeline(database: Database, slug: string, callerId: string): Promise<StarState> {
  const row = await requireStarrablePipeline(database, slug, callerId);
  return database.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(hubStar)
      .where(and(eq(hubStar.userId, callerId), eq(hubStar.pipelineId, row.id)))
      .returning({ pipelineId: hubStar.pipelineId });
    if (!deleted) throw new ConflictError("NOT_STARRED", "You have not starred this pipeline");
    const [updated] = await tx
      .update(hubPipeline)
      .set({ starCount: sql`greatest(${hubPipeline.starCount} - 1, 0)` })
      .where(eq(hubPipeline.id, row.id))
      .returning({ starCount: hubPipeline.starCount });
    if (!updated) throw new NotFoundError("Pipeline");
    return { starred: false, starCount: updated.starCount };
  });
}

/** Copies a pipeline the caller can read into a new one they own. */
export async function forkPipeline(database: Database, slug: string, callerId: string, body: ForkHubPipelineBody) {
  const source = await findReadablePipeline(database, slug, callerId);
  if (!source) throw new NotFoundError("Pipeline");
  return insertPipeline(database, {
    ownerId: callerId,
    title: body.title ?? source.title,
    description: source.description,
    visibility: body.visibility,
    pipeline: source.pipeline,
    forkOf: source.id,
  });
}
