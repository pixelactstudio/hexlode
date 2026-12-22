# The API: Hono on Bun, with Better Auth and Drizzle on Postgres

> Superseded (2026-12-22) by [ADR 0031](./0031-a-helper-website-not-a-platform.md): the API, accounts and the Hub were removed.

Version 4 adds accounts and the Hub, so Hexlode gets a server of its own: `apps/api`, a Hono app on
Bun that serves `/v1` for the Hub and API keys, `/api/auth/*` for Better Auth, `/health` and
`/openapi.json`. It stores everything in PostgreSQL 17 through Drizzle. The web app stays a
browser-local app and calls the API only for accounts and the Hub. This supersedes ADR 0006: the
database and accounts code is no longer dormant, and it moved out of the web app into
`packages/database` and `packages/auth`.

## The parts

- `@hexlode/database` owns the schema, the migrations and the client. Better Auth's tables (`user`,
  `session`, `account`, `verification`, `passkey`, `apikey` and its own `auth_rate_limit`) sit next
  to `hub_pipeline`, `hub_star`, `hub_node` and the API's `rate_limit`. Migrations are committed SQL
  that drizzle-kit generates and drizzle-orm's migrator applies at container start
  (`packages/database/scripts/migrate.ts`), with a ten second `lock_timeout`. drizzle-kit is a
  development dependency, so the API image ships neither it nor the esbuild binaries it brings.
- `@hexlode/auth` configures Better Auth: GitHub and Google sign-in, each on only when both of its
  settings are present; passkeys; API keys with the `hxl_` prefix, stored as SHA-256 hashes and
  limited per key. Email and password sign-in is off.
- `@hexlode/api-contract` holds every route as a `<operationId>Route` export, with strict zod
  schemas for params, query and body and a public schema for each response. The API implements
  these routes; clients and the OpenAPI document are built from the same objects.
- `@hexlode/testing` starts one Postgres 17 container per test run, migrates it once, and clones a
  database per test process from it.

## Decisions and reasons

- **Bun and Hono**, because the API is small, Bun runs its TypeScript without a build step, and
  `@hono/zod-openapi` turns the contract's zod schemas into both validation and the OpenAPI document.
- **Better Auth over HTTP only on an allowlist.** A plugin answers 404 to every Better Auth path
  except sign-in, sign-out, the session, linked accounts, the profile and passkeys. API keys are
  created, listed and revoked only through `/v1/keys`, which needs a signed-in session, so a leaked
  key cannot mint more keys.
- **Cookies stay on the API host.** Session cookies carry no `Domain`, are `HttpOnly` and
  `SameSite=Lax`, and are `Secure` (with the `__Secure-` prefix) whenever `BETTER_AUTH_URL` is https.
  CORS allows only `WEB_ORIGINS`, with credentials. Writes that a browser sends from another site
  are refused even when CORS would let a simple request through.
- **Authorization at the boundary, ownership from records.** Every write loads the record and checks
  its owner against the caller. Archived pipelines and other people's API keys answer 404, as if they
  did not exist; a public or unlisted pipeline someone else owns answers 403 to a write.
- **Rate limits in Postgres**, in fixed one-minute windows per address and per user or API key, so
  several API instances share one count without another service. Better Auth's own limits use a
  separate table, `auth_rate_limit`, because its schema differs.
- **One caller address, resolved by the API.** The connection's peer address, or with
  `CLIENT_IP_HEADER` the header the proxy in front sets; from `x-forwarded-for` the entry
  `CLIENT_IP_TRUSTED_PROXIES` from the right, since entries further left come from the client. IPv6
  callers count by their /64 network. Better Auth reads the same address from a header the API
  sets itself after dropping any copy the client sent, never `x-forwarded-for`.
- **Visibility is text with a check constraint**, not a Postgres enum, so adding a value is a
  one-line migration that does not rewrite the type.
- **Custom nodes are content-addressed.** A module is stored once under the SHA-256 of its bytes,
  so downloads are cacheable forever and served to any origin without credentials. The upload is
  checked against the custom node ABI and the manifest stored is the one the module reports
  (ADR 0023). An owner can archive a node: it leaves the list, but its metadata and module stay
  readable by hash and pipelines may still list it, so pipelines that use it keep working.
- **The Hub stores the `.hexlode` file as it is.** The contract reads pipeline files with the
  schema from `@hexlode/format`, and the API migrates each file to the current version and checks it
  with the format's own parser (node types, settings, ports, loops, tool pins, listed custom nodes)
  before it stores the file the format writes back. Every custom node in `requires` must be in
  `hub_node`. The file is the only copy of the tool and the graph: lists read `isTool` and the node
  count from it.
- **Counts and limits are held by the database.** A trigger on `hub_star` keeps
  `hub_pipeline.star_count` in step with the star rows, whoever deletes them, a deleted user
  included. A trigger on `apikey` takes a per-user advisory lock and refuses a key past the limit
  of 20, so concurrent requests cannot beat it; the route's own check answers the common case with
  a clear 409.
- **Logs are JSON lines** with route patterns, statuses, timings and error names and codes. They
  never carry bodies, query strings, credentials or error messages.
- **Workspaces import each other by package name and their own files by relative path.** The `#/*`
  alias is not used inside these packages, so they load the same way in Bun, drizzle-kit and Vitest
  without alias settings in each, and the Docker image can run the sources unbundled. This covers
  every workspace the API loads at runtime, `@hexlode/format` and `@hexlode/core` included: Bun
  refuses package imports that start with `#/`. Those two also write the `.ts` extension, because
  Node loads them unbundled too, in the worker thread that checks custom node modules, and Node
  resolves a relative import only by its full file name.

## Consequences

- The API needs `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `WEB_ORIGINS`. Its other
  settings have defaults; `apps/api/.env.example` lists them all.
- `compose.yaml` runs the web app on port 3000, the API on 8787 and Postgres 17 with a volume.
- The API image runs as an unprivileged user and migrates before it serves. A separate
  `native-addon` build stage is reserved for the Node-API build of the Rust image engine.
- The limit of 20 API keys is written in both `API_KEY_MAX_PER_USER` and the `apikey` trigger;
  changing it takes a migration as well as the constant.
