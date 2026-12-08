import type { Config } from "drizzle-kit";

import { env } from "./env";

/**
 * Migrations give up on a lock they cannot get within ten seconds instead of queueing behind it,
 * so a migration at container start never stalls the running API's queries behind its own lock.
 */
const MIGRATION_SESSION_OPTIONS = "-c lock_timeout=10s";

function withMigrationSessionOptions(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", MIGRATION_SESSION_OPTIONS);
  return url.toString();
}

export default {
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: env.DATABASE_URL ? withMigrationSessionOptions(env.DATABASE_URL) : env.DATABASE_URL,
  },
  casing: "snake_case",
} satisfies Config;
