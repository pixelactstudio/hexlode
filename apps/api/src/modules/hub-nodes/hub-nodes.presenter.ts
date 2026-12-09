import type { HubNode } from "@hexlode/api-contract/hub/hub-nodes.responses";
import { HubNodeSchema } from "@hexlode/api-contract/hub/hub-nodes.responses";

import type { HubNodeRow } from "./hub-nodes.queries";

export function presentNode(row: HubNodeRow): HubNode {
  return HubNodeSchema.parse({
    sha256: row.sha256,
    name: row.name,
    version: row.version,
    description: row.description,
    manifest: row.manifest,
    manifestVerified: row.manifestVerified,
    sizeBytes: row.sizeBytes,
    owner: { id: row.ownerId, name: row.ownerName },
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  });
}
