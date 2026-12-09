import type { Config } from "drizzle-kit";

import { env } from "./env";
import { withMigrationSessionOptions } from "./src/migration-options";

export default {
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: env.DATABASE_URL ? withMigrationSessionOptions(env.DATABASE_URL) : env.DATABASE_URL,
  },
  casing: "snake_case",
} satisfies Config;
