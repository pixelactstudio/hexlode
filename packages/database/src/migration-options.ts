/**
 * Migrations give up on a lock they cannot get within ten seconds instead of queueing behind it,
 * so a migration at container start never stalls the running API's queries behind its own lock.
 */
export const MIGRATION_SESSION_OPTIONS = "-c lock_timeout=10s";

/** The connection URL with the migration session options added. */
export function withMigrationSessionOptions(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", MIGRATION_SESSION_OPTIONS);
  return url.toString();
}
