import { and, eq, isNull, sql } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";

import { ConflictError, ForbiddenError, NotFoundError } from "../../lib/errors";

/**
 * Takes a node the caller published out of the lists. Its module stays downloadable by hash, so
 * pipelines that use it keep running. Unknown answers 404, someone else's 403, archived twice 409.
 */
export async function archiveNode(database: Database, sha256: string, callerId: string): Promise<void> {
  const [row] = await database
    .select({ ownerId: hubNode.ownerId, archivedAt: hubNode.archivedAt })
    .from(hubNode)
    .where(eq(hubNode.sha256, sha256))
    .limit(1);
  if (!row) throw new NotFoundError("Custom node");
  if (row.ownerId !== callerId) throw new ForbiddenError("Only the owner can archive this custom node");
  const [archived] = await database
    .update(hubNode)
    .set({ archivedAt: sql`now()` })
    .where(and(eq(hubNode.sha256, sha256), eq(hubNode.ownerId, callerId), isNull(hubNode.archivedAt)))
    .returning({ sha256: hubNode.sha256 });
  if (!archived) throw new ConflictError("NODE_ARCHIVED", "The custom node is already archived");
}
