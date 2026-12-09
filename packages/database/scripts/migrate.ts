/**
 * The API container's first step: applies pending migrations, then exits. A failure exits with 1,
 * so the container stops before the server starts on an outdated schema.
 */
import { env } from "../env";
import { migrateDatabase } from "../src/migrate";

try {
  await migrateDatabase(env.DATABASE_URL);
  console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", event: "migrations_applied" }));
} catch (error) {
  // Migration errors name the statement that failed, never request data.
  console.error(
    JSON.stringify({
      time: new Date().toISOString(),
      level: "error",
      event: "migrations_failed",
      errorName: error instanceof Error ? error.name : "Unknown",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
}
