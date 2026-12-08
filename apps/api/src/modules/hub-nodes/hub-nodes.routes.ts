import {
  hubNodesArchiveRoute,
  hubNodesDownloadRoute,
  hubNodesGetRoute,
  hubNodesListRoute,
  hubNodesUploadRoute,
} from "@hexlode/api-contract/hub/hub-nodes.contract";
import { HubNodePageSchema } from "@hexlode/api-contract/hub/hub-nodes.responses";
import { HUB_NODE_MODULE_MAX_BYTES } from "@hexlode/api-contract/constants";
import { CustomNodeError, type InspectedModule } from "@hexlode/core/custom-nodes";
import type { Database } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";

import {
  HUB_NODE_BUSY_RETRY_AFTER_SECONDS,
  HUB_NODE_FORM_MAX_PARTS,
  IMMUTABLE_CACHE_CONTROL,
  QUOTA_KEY_PREFIX,
} from "../../constants";
import {
  AppError,
  ConflictError,
  NotFoundError,
  PayloadTooLargeError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../../lib/errors";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import type { RateLimiter } from "../../lib/rate-limit";
import { limitFormParts } from "../../middleware/form-parts";
import { requireCaller, requirePrincipal } from "../../middleware/principal";
import { archiveNode } from "./hub-nodes.commands";
import { presentNode } from "./hub-nodes.presenter";
import { findNode, findNodeModule, listNodes, storedModuleBytesOf } from "./hub-nodes.queries";
import type { InspectionSlots } from "./inspection-slots";
import { inspectModuleIsolated } from "./verify-module";

export interface HubNodeSettings {
  /** Module checks the process runs at once. */
  inspections: InspectionSlots;
  /** Uploads one user may send per day. */
  uploadsPerDay: number;
  /** Module bytes one owner may keep. */
  storedBytesPerOwner: number;
}

interface HubNodeRouteOptions {
  settings: HubNodeSettings;
  /** Counts uploads in daily windows. */
  quotaLimiter: RateLimiter;
}

/** The key a user's uploads count under, shared by their session and their API keys. */
function uploadQuotaKey(userId: string) {
  return `${QUOTA_KEY_PREFIX}nodes:${userId}`;
}

const listRoute = implementRoute(hubNodesListRoute, [] as const);
const getRoute = implementRoute(hubNodesGetRoute, [] as const);
const uploadRoute = implementRoute(hubNodesUploadRoute, [
  requireCaller,
  limitFormParts(HUB_NODE_FORM_MAX_PARTS),
] as const);
const downloadRoute = implementRoute(hubNodesDownloadRoute, [] as const);
const archiveRoute = implementRoute(hubNodesArchiveRoute, [requireCaller] as const);

/**
 * Checks a module against custom node ABI version 1 and reads its manifest from it. A refused
 * module answers 400 `INVALID_MODULE`, with the check that failed in `details.code`.
 */
async function verifyModule(bytes: Uint8Array): Promise<InspectedModule> {
  try {
    return await inspectModuleIsolated(bytes);
  } catch (reason) {
    if (reason instanceof CustomNodeError) {
      throw new AppError(400, "INVALID_MODULE", reason.message, { code: reason.code });
    }
    throw reason;
  }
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

export function createHubNodeRoutes(database: Database, { settings, quotaLimiter }: HubNodeRouteOptions) {
  return createRouter().openapiRoutes([
    defineRoute(listRoute, async (c) => {
      const query = c.req.valid("query");
      const callerId = c.get("principal")?.userId ?? null;
      if (query.scope === "mine" && !callerId) throw new UnauthorizedError();
      const page = await listNodes(database, query, callerId);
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

      const quota = await quotaLimiter(uploadQuotaKey(caller.userId), settings.uploadsPerDay);
      if (!quota.allowed) {
        throw new TooManyRequestsError(
          quota.resetSeconds,
          "NODE_QUOTA_EXCEEDED",
          `You have uploaded today's ${settings.uploadsPerDay} custom nodes`,
        );
      }
      const stored = await storedModuleBytesOf(database, caller.userId);
      if (stored + form.module.size > settings.storedBytesPerOwner) {
        throw new AppError(
          413,
          "NODE_STORAGE_FULL",
          `Your custom nodes may take up at most ${settings.storedBytesPerOwner} bytes together`,
        );
      }

      const bytes = new Uint8Array(await form.module.arrayBuffer());
      const release = settings.inspections.tryAcquire();
      if (!release) {
        c.header("Retry-After", String(HUB_NODE_BUSY_RETRY_AFTER_SECONDS));
        throw new AppError(503, "NODE_CHECKS_BUSY", "Too many custom nodes are being checked; try again shortly");
      }
      // The manifest stored is the one the module reports, never one the uploader sends.
      let inspected: InspectedModule;
      try {
        inspected = await verifyModule(bytes);
      } finally {
        release();
      }
      const { sha256, manifest } = inspected;

      const [inserted] = await database
        .insert(hubNode)
        .values({
          sha256,
          ownerId: caller.userId,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description,
          manifest,
          manifestVerified: true,
          sizeBytes: bytes.byteLength,
          module: bytes,
        })
        .onConflictDoNothing({ target: hubNode.sha256 })
        .returning({ sha256: hubNode.sha256 });
      if (!inserted)
        throw new ConflictError("NODE_EXISTS", "A custom node with these exact bytes is already published");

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
