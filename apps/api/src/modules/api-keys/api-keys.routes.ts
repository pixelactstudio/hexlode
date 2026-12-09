import { API_KEY_MAX_PER_USER } from "@hexlode/api-contract/constants";
import { apiKeysCreateRoute, apiKeysListRoute, apiKeysRevokeRoute } from "@hexlode/api-contract/keys/api-keys.contract";
import type { ApiKey } from "@hexlode/api-contract/keys/api-keys.responses";
import {
  ApiKeyListSchema,
  ApiKeySchema,
  CreatedApiKeySchema,
  RevokedApiKeySchema,
} from "@hexlode/api-contract/keys/api-keys.responses";
import { and, count, desc, eq } from "@hexlode/database";
import type { Database } from "@hexlode/database/client";
import { apikey } from "@hexlode/database/schema";

import { ConflictError, NotFoundError } from "../../lib/errors";
import { createRouter, defineRoute, implementRoute } from "../../lib/hono";
import { requirePrincipal, requireSession } from "../../middleware/principal";

const SECONDS_PER_DAY = 24 * 60 * 60;

const listRoute = implementRoute(apiKeysListRoute, [requireSession] as const);
const createRoute = implementRoute(apiKeysCreateRoute, [requireSession] as const);
const revokeRoute = implementRoute(apiKeysRevokeRoute, [requireSession] as const);

/** The columns a key's owner may see. The hash and the counters stay in the database. */
const visibleColumns = {
  id: apikey.id,
  name: apikey.name,
  start: apikey.start,
  createdAt: apikey.createdAt,
  expiresAt: apikey.expiresAt,
  lastRequest: apikey.lastRequest,
};

type VisibleKeyRow = NonNullable<Awaited<ReturnType<typeof findOwnKey>>>;

function presentKey(row: VisibleKeyRow): ApiKey {
  return ApiKeySchema.parse({
    id: row.id,
    name: row.name ?? "",
    start: row.start ?? "",
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastRequest?.toISOString() ?? null,
  });
}

async function keyCountOf(database: Database, userId: string): Promise<number> {
  const [row] = await database.select({ total: count() }).from(apikey).where(eq(apikey.referenceId, userId));
  return row?.total ?? 0;
}

function keyLimitError() {
  return new ConflictError("API_KEY_LIMIT", `You can have at most ${API_KEY_MAX_PER_USER} API keys`);
}

async function findOwnKey(database: Database, keyId: string, userId: string) {
  const [row] = await database
    .select(visibleColumns)
    .from(apikey)
    .where(and(eq(apikey.id, keyId), eq(apikey.referenceId, userId)))
    .limit(1);
  return row ?? null;
}

export function createApiKeyRoutes(database: Database) {
  return createRouter().openapiRoutes([
    defineRoute(listRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const rows = await database
        .select(visibleColumns)
        .from(apikey)
        .where(eq(apikey.referenceId, caller.userId))
        .orderBy(desc(apikey.createdAt))
        .limit(API_KEY_MAX_PER_USER);
      return c.json(ApiKeyListSchema.parse({ items: rows.map(presentKey) }), 200);
    }),

    defineRoute(createRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const body = c.req.valid("json");
      if ((await keyCountOf(database, caller.userId)) >= API_KEY_MAX_PER_USER) throw keyLimitError();

      /*
       * The check above answers the common case. Concurrent requests can all pass it, so the
       * database holds the limit itself: a trigger on `apikey` locks the user and refuses the insert
       * past the limit (migration 0002). Better Auth reports that refusal as its own error, so a
       * failure with the user at the limit is the limit.
       */
      const created = await c
        .get("auth")
        .api.createApiKey({
          body: {
            name: body.name,
            userId: caller.userId,
            ...(body.expiresInDays === null ? {} : { expiresIn: body.expiresInDays * SECONDS_PER_DAY }),
          },
        })
        .catch(async (error: unknown) => {
          if ((await keyCountOf(database, caller.userId)) >= API_KEY_MAX_PER_USER) throw keyLimitError();
          throw error;
        });
      const row = await findOwnKey(database, created.id, caller.userId);
      if (!row) throw new NotFoundError("API key");
      return c.json(CreatedApiKeySchema.parse({ key: presentKey(row), plaintext: created.key }), 201);
    }),

    defineRoute(revokeRoute, async (c) => {
      const caller = requirePrincipal(c.get("principal"));
      const [deleted] = await database
        .delete(apikey)
        .where(and(eq(apikey.id, c.req.valid("param").keyId), eq(apikey.referenceId, caller.userId)))
        .returning({ id: apikey.id });
      if (!deleted) throw new NotFoundError("API key");
      return c.json(RevokedApiKeySchema.parse({ id: deleted.id, revoked: true }), 200);
    }),
  ]);
}
