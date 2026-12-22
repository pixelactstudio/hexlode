import { defineConfig } from "vite-plus";

import { unitProject } from "./test-projects.ts";

/** The test config of a workspace whose tests run in Node. */
export default defineConfig({ test: { passWithNoTests: true, projects: [unitProject()] } });
