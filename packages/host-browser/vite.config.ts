import { isWebkitOnly } from "@hexlode/vite-config/browsers";
import { TEST_BROWSERS } from "@hexlode/vite-config/test-browser";
import { browserProject, testFiles, unitProject } from "@hexlode/vite-config/test-projects";
import { defineConfig } from "vite-plus";

import { ENGINE_OPTIMIZE_DEPS, engineBuild } from "./src/vite";

/**
 * Playwright's WebKit build fails every OPFS call with UnknownError, so a WebKit-only run skips
 * the suites that need OPFS. Chromium and Firefox run them.
 */
const OPFS_SUITES = ["src/__tests__/opfs.browser.test.ts", "src/__tests__/pool-host.browser.test.ts"];

export default defineConfig({
  optimizeDeps: ENGINE_OPTIMIZE_DEPS,
  worker: { format: "es" },
  plugins: [engineBuild()],
  test: {
    passWithNoTests: true,
    projects: [
      unitProject(),
      browserProject({
        name: "browser",
        include: testFiles("browser"),
        exclude: isWebkitOnly(TEST_BROWSERS) ? OPFS_SUITES : [],
        testTimeout: 60_000,
      }),
    ],
  },
});
