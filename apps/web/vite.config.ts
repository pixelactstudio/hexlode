import babel from "@rolldown/plugin-babel";
import { sentryTanstackStart } from "@sentry/tanstackstart-react/vite";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, type ViteUserConfig } from "vite-plus";

import { isWebkitOnly } from "@hexlode/vite-config/browsers";
import { TEST_BROWSERS } from "@hexlode/vite-config/test-browser";
import { browserProject, testFiles, unitProject } from "@hexlode/vite-config/test-projects";

import { codecLicences, ENGINE_OPTIMIZE_DEPS, engineBuild } from "@hexlode/host-browser/vite";
import { serviceWorker } from "#/features/offline/build-plugin";
import { OFFLINE_PAGES } from "#/features/offline/pages";
import { browserMemory, writeReport } from "./vitest.commands.ts";

/**
 * Playwright's WebKit build fails every OPFS call with UnknownError, so a WebKit-only run skips
 * the suites that need OPFS. Chromium and Firefox run them; WebKit still runs codecs and metadata.
 */
const OPFS_SUITES = [
  "src/features/runs/__tests__/run-controller.browser.test.ts",
  "src/features/runs/__tests__/run-results.browser.test.ts",
  "src/features/studio/__tests__/studio-session.browser.test.ts",
];

/** Options the app and its tests share. */
const shared = {
  resolve: { tsconfigPaths: true },
  // The engine's codecs: jSquash stays out of pre-bundling, libheif-js's CommonJS loader goes in.
  optimizeDeps: ENGINE_OPTIMIZE_DEPS,
  worker: { format: "es" },
} satisfies ViteUserConfig;

function appConfig(): ViteUserConfig {
  return {
    ...shared,
    // The dev server is also opened from other devices on the tailnet, such as the T3 Code preview.
    server: { allowedHosts: [".ts.net"] },
    plugins: [
      devtools(),
      nitro({ rollupConfig: { external: [/^@sentry\//] } }),
      tailwindcss(),
      tanstackStart(),
      viteReact(),
      babel({ presets: [reactCompilerPreset()] }),
      codecLicences(),
      // Names the app and codec versions in step cache keys, so updates never reuse stale results.
      engineBuild(),
      // Writes /sw.js with every build file listed, so the app works offline after one visit.
      serviceWorker({ entry: "src/features/offline/service-worker.ts", pages: OFFLINE_PAGES }),
      // Last, as Sentry's guide asks. Uploads source maps when SENTRY_AUTH_TOKEN, SENTRY_ORG and
      // SENTRY_PROJECT are set at build time, then deletes them from the output. The tunnel sends
      // browser reports through this server, at a path generated per build, past content blockers.
      sentryTanstackStart({ tunnelRoute: true, telemetry: false }),
    ],
  };
}

/**
 * Four projects: unit tests in Node, browser tests in headless browsers from `VITEST_BROWSERS`
 * (Chromium by default), the scale test, and e2e tests against the production build.
 */
function testConfig(): ViteUserConfig {
  return {
    ...shared,
    plugins: [engineBuild()],
    test: {
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/__tests__/**", "src/routeTree.gen.ts", "src/features/theme/hexlode.js", "src/**/*.d.ts"],
        reporter: ["text-summary", "lcov", "json-summary"],
        // Floors a few points under current coverage, so it cannot quietly drop. Raise them as it grows.
        thresholds: { statements: 55, branches: 40, functions: 45, lines: 55 },
      },
      projects: [
        unitProject(),
        {
          extends: true,
          test: {
            // Drives the production build in Chromium through Playwright. Build the app first.
            name: "e2e",
            environment: "node",
            include: testFiles("e2e"),
            // Generous, so a busy machine slows the first visit's downloads without failing them.
            testTimeout: 180_000,
            hookTimeout: 300_000,
            // Each file starts its own server and Chromium; one at a time keeps the runner calm.
            fileParallelism: false,
          },
        },
        browserProject({
          name: "scale",
          include: testFiles("scale"),
          testTimeout: 60 * 60_000,
          commands: { browserMemory: () => browserMemory(), writeReport },
        }),
        browserProject({
          name: "browser",
          include: testFiles("browser"),
          exclude: isWebkitOnly(TEST_BROWSERS) ? OPFS_SUITES : [],
          testTimeout: 60_000,
        }),
      ],
    },
  };
}

export default defineConfig(({ mode }) => (mode === "test" ? testConfig() : appConfig()));
