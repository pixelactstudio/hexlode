/**
 * Applies the committed migrations with drizzle-orm's migrator, the way the API container does at
 * start. drizzle-kit stays a development tool for generating migrations, so the image ships
 * neither it nor the esbuild binaries it brings.
 */
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

import { withMigrationSessionOptions } from "./migration-options";

/** The committed migrations, in the order `meta/_journal.json` lists them. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Applies every migration the database has not recorded yet, on one connection. */
export async function migrateDatabase(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: withMigrationSessionOptions(databaseUrl), max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await pool.end();
  }
}
