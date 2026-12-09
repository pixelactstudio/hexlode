import { defineConfig } from "vite-plus";

import { integrationProject, unitProject, type IntegrationProjectOptions } from "./test-projects.ts";

export interface NodeTestOptions {
  /** Adds the integration project, with the setup files of the services it needs. */
  integration?: IntegrationProjectOptions;
}

/** The test config of a workspace whose tests run in Node. */
export function nodeTestConfig({ integration }: NodeTestOptions = {}) {
  const projects = integration ? [unitProject(), integrationProject(integration)] : [unitProject()];
  return defineConfig({ test: { passWithNoTests: true, projects } });
}

export default nodeTestConfig();
