import { browserProject, testFiles } from "@hexlode/vite-config/test-projects";
import { ENGINE_OPTIMIZE_DEPS } from "@hexlode/host-browser/vite";
import { defineConfig } from "vite-plus";

/** The conformance cases, run by the browser engine in headless browsers. */
export default defineConfig({
  optimizeDeps: ENGINE_OPTIMIZE_DEPS,
  worker: { format: "es" },
  test: {
    projects: [browserProject({ name: "conformance", include: testFiles("browser"), testTimeout: 120_000 })],
  },
});
