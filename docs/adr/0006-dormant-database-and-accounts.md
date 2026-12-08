# Database and accounts stay in the code, unused

> Superseded (2026-12-09) by ADR 0022: version 4 uses the database and accounts through its own API,
> and the code moved out of the web app into `packages/database` and `packages/auth`.

Drizzle, PostgreSQL and Better Auth stay in the repository although version 1 does not use them,
because the cloud mode that needs them is planned soon after. They must keep compiling, and no
version 1 feature may depend on them. `DATABASE_URL` is optional so a fresh clone runs without a
database.
