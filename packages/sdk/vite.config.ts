import { browserProject, testFiles, unitProject } from "@hexlode/vite-config/test-projects";
import { defineConfig } from "vite-plus";

import { codecLicences, ENGINE_OPTIMIZE_DEPS } from "@hexlode/host-browser/vite";

import { WORKER_BUILD_FILE, WORKER_SOURCE_FILE } from "./src/constants";

/** What every bundle of `vp pack` shares. All of them write to `dist`, after the worker is there. */
const PACK = {
  format: ["esm" as const],
  tsconfig: "tsconfig.build.json",
  dts: { tsconfig: "tsconfig.build.json" },
  fixedExtension: false,
  clean: false,
  deps: { onlyBundle: false as const },
};

/** Turns the worker's source name in the element's code into the name the worker build writes. */
const WORKER_SOURCE_PATTERN = new RegExp(`(["'])\\./${WORKER_SOURCE_FILE.replaceAll(".", "\\.")}\\1`, "g");

/**
 * Two builds make the package, and `dist` is what a CDN serves as it is:
 *
 * - `vp build` bundles the engine worker, `src/sdk.worker.ts`, into `dist/sdk.worker.js`, with
 *   the codecs' WebAssembly and the HEIC decoder in `dist/assets/`. Every URL between those files
 *   is relative (`new URL(..., import.meta.url)`), so they load from wherever `dist` is served.
 * - `vp pack` bundles the element, `src/index.ts`, into `dist/index.js`, with its type
 *   declarations. It starts the worker with `new Worker(new URL("./sdk.worker.js",
 *   import.meta.url))`, the form app bundlers recognise, so a site that bundles the package
 *   bundles the worker and its codecs too. It also bundles what runs in Node.js: the Vite plugin,
 *   `src/vite.ts`, and the `hexlode-sdk` command, `src/cli.ts`.
 */
export default defineConfig({
  optimizeDeps: ENGINE_OPTIMIZE_DEPS,
  worker: { format: "es" },
  plugins: [codecLicences()],
  experimental: {
    renderBuiltUrl: () => ({ relative: true }),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    copyPublicDir: false,
    modulePreload: false,
    rolldownOptions: {
      input: { "sdk.worker": `src/${WORKER_SOURCE_FILE}` },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  pack: [
    {
      ...PACK,
      entry: { index: "src/index.ts" },
      platform: "browser",
      plugins: [
        {
          name: "hexlode-sdk:worker-file",
          transform(code: string) {
            return code.includes(WORKER_SOURCE_FILE)
              ? code.replaceAll(WORKER_SOURCE_PATTERN, `$1./${WORKER_BUILD_FILE}$1`)
              : null;
          },
        },
      ],
    },
    {
      ...PACK,
      entry: { vite: "src/vite.ts", cli: "src/cli.ts" },
      platform: "node",
    },
  ],
  test: {
    projects: [
      unitProject(),
      browserProject({ name: "browser", include: testFiles("browser"), testTimeout: 60_000 }),
    ],
  },
});
