import { z } from "zod";

import type { HubPipelineListQuery } from "@hexlode/api-contract/hub/hub-pipelines.validators";
import type { SQL } from "@hexlode/database";
import { alias, and, desc, eq, ilike, isNull, or, sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { hubPipeline, hubStar, user } from "@hexlode/database/schema";

import { containsPattern, decodeCursor, encodeCursor } from "../../lib/cursor";

const parent = alias(hubPipeline, "parent");

/** Timestamps travel in cursors as Postgres text, which keeps the microseconds a JS Date drops. */
const timestampTextSchema = z.string().min(1).max(40);

const RecentCursorSchema = z.object({ k: z.literal("recent"), c: timestampTextSchema, i: z.uuid() }).strict();
const StarsCursorSchema = z
  .object({ k: z.literal("stars"), s: z.number().int().nonnegative(), c: timestampTextSchema, i: z.uuid() })
  .strict();

function starredBy(callerId: string | null): SQL<boolean> {
  if (!callerId) return sql<boolean>`false`;
  return sql<boolean>`exists (select 1 from ${hubStar} where ${hubStar.userId} = ${callerId} and ${hubStar.pipelineId} = ${hubPipeline.id})`;
}

/*
 * Whether a pipeline is a tool and how many nodes it has are read from its file, the one place the
 * Hub keeps them, so they can never disagree with what the pipeline opens as.
 */
const isToolColumn = sql<boolean>`(${hubPipeline.pipeline} -> 'tool') is not null`.mapWith(Boolean);
const nodeCountColumn =
  sql<number>`coalesce(jsonb_array_length(${hubPipeline.pipeline} -> 'pipeline' -> 'nodes'), 0)`.mapWith(Number);

const summaryColumns = {
  id: hubPipeline.id,
  slug: hubPipeline.slug,
  title: hubPipeline.title,
  description: hubPipeline.description,
  visibility: hubPipeline.visibility,
  isTool: isToolColumn,
  nodeCount: nodeCountColumn,
  starCount: hubPipeline.starCount,
  ownerId: hubPipeline.ownerId,
  ownerName: user.name,
  parentSlug: parent.slug,
  parentOwnerId: parent.ownerId,
  parentVisibility: parent.visibility,
  parentArchivedAt: parent.archivedAt,
  createdAt: hubPipeline.createdAt,
  updatedAt: hubPipeline.updatedAt,
  archivedAt: hubPipeline.archivedAt,
  createdAtText: sql<string>`${hubPipeline.createdAt}::text`,
};

function selectSummaries(database: Database) {
  return database
    .select(summaryColumns)
    .from(hubPipeline)
    .innerJoin(user, eq(user.id, hubPipeline.ownerId))
    .leftJoin(parent, eq(parent.id, hubPipeline.forkOf));
}

export type HubPipelineSummaryRow = Awaited<ReturnType<typeof selectSummaries>>[number];

export interface PipelinePage {
  rows: HubPipelineSummaryRow[];
  nextCursor: string | null;
}

/** Public pipelines, or the caller's own with `scope=mine`, newest or most starred first. */
export async function listPipelines(
  database: Database,
  query: HubPipelineListQuery,
  callerId: string | null,
): Promise<PipelinePage> {
  const conditions: (SQL | undefined)[] = [
    query.scope === "mine" && callerId
      ? eq(hubPipeline.ownerId, callerId)
      : and(eq(hubPipeline.visibility, "public"), isNull(hubPipeline.archivedAt)),
  ];
  if (query.q) {
    const pattern = containsPattern(query.q);
    conditions.push(or(ilike(hubPipeline.title, pattern), ilike(hubPipeline.description, pattern)));
  }

  if (query.sort === "stars") {
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor, StarsCursorSchema);
      conditions.push(
        sql`(${hubPipeline.starCount}, ${hubPipeline.createdAt}, ${hubPipeline.id}) < (${cursor.s}, ${cursor.c}::timestamptz, ${cursor.i}::uuid)`,
      );
    }
    const rows = await selectSummaries(database)
      .where(and(...conditions))
      .orderBy(desc(hubPipeline.starCount), desc(hubPipeline.createdAt), desc(hubPipeline.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      rows: page,
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor({ k: "stars", s: last.starCount, c: last.createdAtText, i: last.id })
          : null,
    };
  }

  if (query.cursor) {
    const cursor = decodeCursor(query.cursor, RecentCursorSchema);
    conditions.push(sql`(${hubPipeline.createdAt}, ${hubPipeline.id}) < (${cursor.c}::timestamptz, ${cursor.i}::uuid)`);
  }
  const rows = await selectSummaries(database)
    .where(and(...conditions))
    .orderBy(desc(hubPipeline.createdAt), desc(hubPipeline.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor:
      rows.length > query.limit && last ? encodeCursor({ k: "recent", c: last.createdAtText, i: last.id }) : null,
  };
}

export async function findPipelineDetail(database: Database, id: string, callerId: string | null) {
  const [row] = await database
    .select({ ...summaryColumns, pipeline: hubPipeline.pipeline, starredByMe: starredBy(callerId) })
    .from(hubPipeline)
    .innerJoin(user, eq(user.id, hubPipeline.ownerId))
    .leftJoin(parent, eq(parent.id, hubPipeline.forkOf))
    .where(eq(hubPipeline.id, id))
    .limit(1);
  return row ?? null;
}

export type HubPipelineDetailRow = NonNullable<Awaited<ReturnType<typeof findPipelineDetail>>>;

export interface PipelineAccessRow {
  id: string;
  ownerId: string;
  archivedAt: Date | null;
  pipeline: Record<string, unknown>;
  title: string;
  description: string;
}

/**
 * The pipeline behind a slug, as far as the caller may see it. Archived pipelines exist only for
 * their owner; to everyone else they are missing, like slugs that never existed.
 */
export async function findReadablePipeline(
  database: Database,
  slug: string,
  callerId: string | null,
): Promise<PipelineAccessRow | null> {
  const [row] = await database
    .select({
      id: hubPipeline.id,
      ownerId: hubPipeline.ownerId,
      archivedAt: hubPipeline.archivedAt,
      pipeline: hubPipeline.pipeline,
      title: hubPipeline.title,
      description: hubPipeline.description,
    })
    .from(hubPipeline)
    .where(eq(hubPipeline.slug, slug))
    .limit(1);
  if (!row) return null;
  if (row.archivedAt !== null && row.ownerId !== callerId) return null;
  return row;
}
