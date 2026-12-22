# Database and accounts stay in the code, unused

> The packages ADR 0022 describes were removed too (2026-12-22): [ADR 0031](./0031-a-helper-website-not-a-platform.md).

Superseded in version 4 by [ADR 0022](./0022-the-api-hono-on-bun-better-auth-and-drizzle.md): the
dormant code left the web app when it became `apps/web`
([ADR 0018](./0018-a-pnpm-and-turbo-monorepo-on-vite-plus.md)), and the database and accounts
return as the `@hexlode/database` and `@hexlode/auth` packages that the API uses.

Drizzle, PostgreSQL and Better Auth stay in the repository although version 1 does not use them,
because the cloud mode that needs them is planned soon after. They must keep compiling, and no
version 1 feature may depend on them. `DATABASE_URL` is optional so a fresh clone runs without a
database.
