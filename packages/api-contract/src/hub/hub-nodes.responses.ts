import { z } from "../lib/zod";

import { HubAuthorSchema } from "./hub-pipelines.responses";
import { HubNodeManifestSchema, Sha256Schema } from "./hub-nodes.validators";

export const HubNodeSchema = z
  .object({
    sha256: Sha256Schema,
    name: z.string(),
    version: z.string(),
    description: z.string(),
    manifest: HubNodeManifestSchema,
    manifestVerified: z.boolean().openapi({
      description: "False until the API can load the module and check it against its manifest.",
    }),
    sizeBytes: z.number().int().positive(),
    owner: HubAuthorSchema,
    createdAt: z.iso.datetime({ offset: true }),
    archivedAt: z.iso.datetime({ offset: true }).nullable().openapi({
      description: "When the owner archived the node. Archived nodes leave the list but stay readable by their hash.",
    }),
  })
  .strict()
  .openapi("HubNode");

export const HubNodePageSchema = z
  .object({ items: z.array(HubNodeSchema), nextCursor: z.string().nullable() })
  .strict()
  .openapi("HubNodePage");

export type HubNode = z.infer<typeof HubNodeSchema>;
export type HubNodePage = z.infer<typeof HubNodePageSchema>;
