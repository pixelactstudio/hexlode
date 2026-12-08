import { browserProject, testFiles, unitProject } from "@hexlode/vite-config/test-projects";
import { defineConfig } from "vite-plus";

import manifest from "./package.json" with { type: "json" };

/** jSquash loads its WebAssembly with `new URL(..., import.meta.url)`, which pre-bundling breaks. */
const JSQUASH_PACKAGES = Object.keys(manifest.dependencies).filter((name) => name.startsWith("@jsquash/"));

/** Unit tests in Node, and the codec and node tests in headless browsers. */
export default defineConfig({
  // libheif-js ships a CommonJS loader, which must be pre-bundled. Listing it keeps a first run
  // from finding it late and reloading the page while tests are running.
  optimizeDeps: {
    exclude: JSQUASH_PACKAGES,
    include: ["libheif-js/libheif-wasm/libheif.js"],
  },
  worker: { format: "es" },
  test: {
    passWithNoTests: true,
    projects: [
      unitProject(),
      browserProject({ name: "browser", include: testFiles("browser"), testTimeout: 60_000 }),
    ],
  },
});
