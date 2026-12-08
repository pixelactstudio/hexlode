import { applyTestEnv, PINNED_TEST_ENV } from "./process-env-setup";
import { assignWorkerDatabase } from "./worker-database";

applyTestEnv(PINNED_TEST_ENV);
await assignWorkerDatabase();
