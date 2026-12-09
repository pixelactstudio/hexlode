import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { PostgreSqlContainer } from "@testcontainers/postgresql";

import { migrateDatabase } from "@hexlode/database/migrate";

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
  // The same migrator the API container runs at start, so every integration test covers it.
  const migrated = await migrateDatabase(connectionUri).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  if (!migrated.ok) {
    await container.stop();
    throw migrated.error;
  }
  return { connectionUri, container, stop: async () => void (await container.stop()) };
}
