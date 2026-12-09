import { processEnvironment } from "../env";
import type { TemplateDatabase } from "./database";
import { startTemplateDatabase } from "./database";
import { applyTestEnv, PINNED_TEST_ENV } from "./process-env-setup";
import { TEMPLATE_DATABASE_URL_VARIABLE } from "./worker-database";

let templateDatabase: TemplateDatabase | undefined;

/** Starts one migrated Postgres for the whole run; each test process clones its own database from it. */
export async function setup() {
  applyTestEnv(PINNED_TEST_ENV);
  templateDatabase = await startTemplateDatabase();
  processEnvironment[TEMPLATE_DATABASE_URL_VARIABLE] = templateDatabase.connectionUri;
  processEnvironment.DATABASE_URL = templateDatabase.connectionUri;
}

export async function teardown() {
  await templateDatabase?.stop();
  templateDatabase = undefined;
}
