import { z } from "zod";

import type { HubNodeListQuery } from "@hexlode/api-contract/hub/hub-nodes.validators";
import type { SQL } from "@hexlode/database";
import { and, desc, eq, ilike, inArray, isNull, sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { hubNode, user } from "@hexlode/database/schema";

import { containsPattern, decodeCursor, encodeCursor } from "../../lib/cursor";

const NodeCursorSchema = z.object({ c: z.string().min(1).max(40), s: z.string().regex(/^[0-9a-f]{64}$/) }).strict();

/** Everything about a node except its module bytes, which only the download reads. */
const metadataColumns = {
  sha256: hubNode.sha256,
  name: hubNode.name,
  version: hubNode.version,
  description: hubNode.description,
  manifest: hubNode.manifest,
  manifestVerified: hubNode.manifestVerified,
  sizeBytes: hubNode.sizeBytes,
  ownerId: hubNode.ownerId,
  ownerName: user.name,
  createdAt: hubNode.createdAt,
  archivedAt: hubNode.archivedAt,
  createdAtText: sql<string>`${hubNode.createdAt}::text`,
};

function selectMetadata(database: Database) {
  return database.select(metadataColumns).from(hubNode).innerJoin(user, eq(user.id, hubNode.ownerId));
}

export type HubNodeRow = Awaited<ReturnType<typeof selectMetadata>>[number];

/** Everyone's nodes that are not archived, or the caller's own with `scope=mine`, newest first. */
export async function listNodes(database: Database, query: HubNodeListQuery, callerId: string | null) {
  const conditions: (SQL | undefined)[] = [
    query.scope === "mine" && callerId ? eq(hubNode.ownerId, callerId) : isNull(hubNode.archivedAt),
  ];
  if (query.q) conditions.push(ilike(hubNode.name, containsPattern(query.q)));
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor, NodeCursorSchema);
    conditions.push(sql`(${hubNode.createdAt}, ${hubNode.sha256}) < (${cursor.c}::timestamptz, ${cursor.s})`);
  }
  const rows = await selectMetadata(database)
    .where(and(...conditions))
    .orderBy(desc(hubNode.createdAt), desc(hubNode.sha256))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor: rows.length > query.limit && last ? encodeCursor({ c: last.createdAtText, s: last.sha256 }) : null,
  };
}

/** A node by its hash, archived or not: pipelines that use an archived node still need it. */
export async function findNode(database: Database, sha256: string): Promise<HubNodeRow | null> {
  const [row] = await selectMetadata(database).where(eq(hubNode.sha256, sha256)).limit(1);
  return row ?? null;
}

/** A node's module by its hash, archived or not, for the same reason. */
export async function findNodeModule(database: Database, sha256: string): Promise<Uint8Array | null> {
  const [row] = await database
    .select({ module: hubNode.module })
    .from(hubNode)
    .where(eq(hubNode.sha256, sha256))
    .limit(1);
  return row?.module ?? null;
}

/** The module bytes an owner keeps in the Hub, archived nodes included, since their modules stay. */
export async function storedModuleBytesOf(database: Database, ownerId: string): Promise<number> {
  const [row] = await database
    .select({ total: sql<number>`coalesce(sum(${hubNode.sizeBytes}), 0)`.mapWith(Number) })
    .from(hubNode)
    .where(eq(hubNode.ownerId, ownerId));
  return row?.total ?? 0;
}

/** Which of these hashes the Hub holds, archived or not, without reading their modules. */
export async function findNodeHashes(database: Database, hashes: readonly string[]): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const rows = await database
    .select({ sha256: hubNode.sha256 })
    .from(hubNode)
    .where(inArray(hubNode.sha256, [...hashes]));
  return new Set(rows.map((row) => row.sha256));
}

/** The modules of these hashes, archived or not, for server runs of pipelines that use them. */
export async function findNodeModules(
  database: Database,
  hashes: readonly string[],
): Promise<{ sha256: string; module: Uint8Array }[]> {
  if (hashes.length === 0) return [];
  return database
    .select({ sha256: hubNode.sha256, module: hubNode.module })
    .from(hubNode)
    .where(inArray(hubNode.sha256, [...hashes]));
}
