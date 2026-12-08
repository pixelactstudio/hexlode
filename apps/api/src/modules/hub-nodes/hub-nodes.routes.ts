import {
  hubNodesArchiveRoute,
  hubNodesDownloadRoute,
  hubNodesGetRoute,
  hubNodesListRoute,
  hubNodesUploadRoute,
} from "@hexlode/api-contract/hub/hub-nodes.contract";
import { HubNodePageSchema } from "@hexlode/api-contract/hub/hub-nodes.responses";
import { HubNodeManifestSchema } from "@hexlode/api-contract/hub/hub-nodes.validators";
import { HUB_NODE_MODULE_MAX_BYTES } from "@hexlode/api-contract/constants";
import type { Database } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";

import { IMMUTABLE_CACHE_CONTROL } from "../../constants";
import { BadRequestError, ConflictError, NotFoundError, PayloadTooLargeError, ValidationError } from "../../lib/errors";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import { requireCaller, requirePrincipal } from "../../middleware/principal";
import { archiveNode } from "./hub-nodes.commands";
import { presentNode } from "./hub-nodes.presenter";
import { findNode, findNodeModule, listNodes } from "./hub-nodes.queries";
import { hasWasmHeader, isWithinModuleLimit, sha256Hex } from "./wasm-module";

const listRoute = implementRoute(hubNodesListRoute, [] as const);
const getRoute = implementRoute(hubNodesGetRoute, [] as const);
const uploadRoute = implementRoute(hubNodesUploadRoute, [requireCaller] as const);
const downloadRoute = implementRoute(hubNodesDownloadRoute, [] as const);
const archiveRoute = implementRoute(hubNodesArchiveRoute, [requireCaller] as const);

function parseManifest(text: string) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BadRequestError("The manifest is not valid JSON", "INVALID_MANIFEST");
  }
  const manifest = HubNodeManifestSchema.safeParse(json);
  if (!manifest.success) throw new ValidationError(manifest.error);
  return manifest.data;
}

function entityTagOf(sha256: string) {
  return `"${sha256}"`;
}

function matchesEntityTag(ifNoneMatch: string | undefined, entityTag: string) {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").some((candidate) => {
    const tag = candidate.trim();
    return tag === "*" || tag === entityTag || tag === `W/${entityTag}`;
  });
}

export function createHubNodeRoutes(database: Database) {
  return createRouter().openapiRoutes([
    defineRoute(listRoute, async (c) => {
      const page = await listNodes(database, c.req.valid("query"));
      return c.json(HubNodePageSchema.parse({ items: page.rows.map(presentNode), nextCursor: page.nextCursor }), 200);
    }),

    defineRoute(getRoute, async (c) => {
      const row = await findNode(database, c.req.valid("param").sha256);
      if (!row) throw new NotFoundError("Custom node");
      return c.json(presentNode(row), 200);
    }),

    defineRoute(uploadRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const form = c.req.valid("form");
      if (form.module.size > HUB_NODE_MODULE_MAX_BYTES) throw new PayloadTooLargeError(HUB_NODE_MODULE_MAX_BYTES);
      if (!isWithinModuleLimit(form.module.size)) throw new BadRequestError("The module is empty", "INVALID_MODULE");
      const bytes = new Uint8Array(await form.module.arrayBuffer());
      if (!hasWasmHeader(bytes)) throw new BadRequestError("The module is not a WebAssembly binary", "INVALID_MODULE");
      const manifest = parseManifest(form.manifest);
      const sha256 = await sha256Hex(bytes);

      const [inserted] = await database
        .insert(hubNode)
        .values({
          sha256,
          ownerId: caller.userId,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          manifest,
          manifestVerified: false,
          sizeBytes: bytes.byteLength,
          module: bytes,
        })
        .onConflictDoNothing({ target: hubNode.sha256 })
        .returning({ sha256: hubNode.sha256 });
      if (!inserted) throw new ConflictError("NODE_EXISTS", "A custom node with these exact bytes is already published");

      const row = await findNode(database, sha256);
      if (!row) throw new NotFoundError("Custom node");
      return c.json(presentNode(row), 201);
    }),

    defineRoute(archiveRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const { sha256 } = c.req.valid("param");
      await archiveNode(database, sha256, caller.userId);
      const row = await findNode(database, sha256);
      if (!row) throw new NotFoundError("Custom node");
      return c.json(presentNode(row), 200);
    }),

    defineRoute(downloadRoute, async (c) => {
      const { sha256 } = c.req.valid("param");
      const moduleBytes = await findNodeModule(database, sha256);
      if (!moduleBytes) throw new NotFoundError("Custom node");
      const entityTag = entityTagOf(sha256);
      c.header("Cache-Control", IMMUTABLE_CACHE_CONTROL);
      c.header("ETag", entityTag);
      c.header("Cross-Origin-Resource-Policy", "cross-origin");
      if (matchesEntityTag(c.req.header("if-none-match"), entityTag)) return c.body(null, 304);
      c.header("Content-Type", "application/wasm");
      c.header("Content-Disposition", `attachment; filename="${sha256}.wasm"`);
      return c.body(new Uint8Array(moduleBytes), 200);
    }),
  ]);
}
