import { Client } from "pg";

import { processEnvironment } from "../env";

export const TEMPLATE_DATABASE_URL_VARIABLE = "TEST_TEMPLATE_DATABASE_URL";

/** Serialises `CREATE DATABASE … TEMPLATE`, which fails while another session uses the template. */
const WORKER_DATABASE_LOCK_KEY = 4_812_337;

function readTemplateDatabaseUrl(environment: NodeJS.ProcessEnv) {
  const templateUrl = environment[TEMPLATE_DATABASE_URL_VARIABLE];
  if (!templateUrl) {
    throw new Error(
      `${TEMPLATE_DATABASE_URL_VARIABLE} is missing; run integration tests with the testing global setup.`,
    );
  }
  return new URL(templateUrl);
}

export function databaseNameOf(connectionUrl: URL) {
  return decodeURIComponent(connectionUrl.pathname.slice(1));
}

export function withDatabaseName(connectionUrl: URL, databaseName: string) {
  const renamed = new URL(connectionUrl);
  renamed.pathname = `/${encodeURIComponent(databaseName)}`;
  return renamed;
}

export function quoteIdentifier(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/** Each test process gets its own copy of the migrated template, named after its process id. */
export function workerDatabaseUrl(templateUrl: URL, processId: number) {
  return withDatabaseName(templateUrl, `${databaseNameOf(templateUrl)}_worker_${processId}`);
}

async function cloneTemplateOnce(templateUrl: URL, workerDatabaseName: string) {
  const client = new Client({ connectionString: withDatabaseName(templateUrl, "postgres").toString() });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [WORKER_DATABASE_LOCK_KEY]);
    const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [workerDatabaseName]);
    if (existing.rowCount === 0) {
      await client.query(
        `CREATE DATABASE ${quoteIdentifier(workerDatabaseName)} TEMPLATE ${quoteIdentifier(databaseNameOf(templateUrl))}`,
      );
    }
  } finally {
    await client.end();
  }
}

/** Points `DATABASE_URL` at this process's own database, creating it from the template first. */
export async function assignWorkerDatabase(
  environment: NodeJS.ProcessEnv = processEnvironment,
  processId = process.pid,
) {
  const templateUrl = readTemplateDatabaseUrl(environment);
  const workerUrl = workerDatabaseUrl(templateUrl, processId);
  if (environment.DATABASE_URL === workerUrl.toString()) return;
  await cloneTemplateOnce(templateUrl, databaseNameOf(workerUrl));
  environment.DATABASE_URL = workerUrl.toString();
}
