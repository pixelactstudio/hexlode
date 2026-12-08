import { fileURLToPath } from "node:url";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/** The committed migrations of `@hexlode/database`, applied in order. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../database/drizzle", import.meta.url));

/** The same major version as `compose.yaml` and production. */
export const TEST_POSTGRES_IMAGE = "postgres:17";

/** Tests throw their databases away, so durability buys nothing. */
const TEST_POSTGRES_SETTINGS = ["fsync=off", "synchronous_commit=off", "full_page_writes=off"];

export interface TemplateDatabase {
  connectionUri: string;
  container: StartedPostgreSqlContainer;
  stop: () => Promise<void>;
}

/** Starts Postgres and migrates its database, which then serves as the template for worker databases. */
export async function startTemplateDatabase(): Promise<TemplateDatabase> {
  const container = await new PostgreSqlContainer(TEST_POSTGRES_IMAGE)
    .withCommand(["postgres", ...TEST_POSTGRES_SETTINGS.flatMap((setting) => ["-c", setting])])
    .start();
  const connectionUri = container.getConnectionUri();
  const pool = new Pool({ connectionString: connectionUri });
  const migrated = await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER }).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  await pool.end();
  if (!migrated.ok) {
    await container.stop();
    throw migrated.error;
  }
  return { connectionUri, container, stop: async () => void (await container.stop()) };
}
