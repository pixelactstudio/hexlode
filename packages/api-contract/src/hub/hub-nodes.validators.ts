import { z } from "../lib/zod";

import { customNodeManifestSchema } from "@hexlode/format";

import {
  CURSOR_MAX_LENGTH,
  HUB_NODE_SCOPES,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  SEARCH_QUERY_MAX_LENGTH,
  SHA256_HEX_PATTERN,
} from "../constants";

export const Sha256Schema = z
  .string()
  .regex(SHA256_HEX_PATTERN)
  .openapi({ description: "Lower-case hex SHA-256 of the WebAssembly module.", example: "0".repeat(64) });

export const HubNodeParamsSchema = z
  .object({ sha256: Sha256Schema.openapi({ param: { name: "sha256", in: "path" } }) })
  .strict();

export const HubNodeListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(SEARCH_QUERY_MAX_LENGTH).optional(),
    scope: z.enum(HUB_NODE_SCOPES).default("public").openapi({
      description:
        "`public` lists everyone's custom nodes that are not archived; `mine` lists the caller's own, archived ones included.",
    }),
    cursor: z.string().min(1).max(CURSOR_MAX_LENGTH).optional(),
    limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  })
  .strict();

/**
 * What a custom node's module reports through `hexlode_manifest`. The API reads it from the module
 * itself when the module is uploaded; nothing the uploader sends is stored as the manifest.
 */
export const HubNodeManifestSchema = customNodeManifestSchema;

const fileSchema = z
  .custom<File>((value) => value instanceof File, { message: "Expected a file" })
  .openapi({ type: "string", format: "binary" });

export const UploadHubNodeFormSchema = z
  .object({
    module: fileSchema.openapi({
      description: "The WebAssembly module, at most 4 MB. Its manifest is read from the module itself.",
    }),
  })
  .strict()
  .openapi("UploadHubNodeForm");

export type HubNodeListQuery = z.infer<typeof HubNodeListQuerySchema>;
export type HubNodeManifest = z.infer<typeof HubNodeManifestSchema>;
export type UploadHubNodeForm = z.infer<typeof UploadHubNodeFormSchema>;
