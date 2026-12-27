import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig, type ViteUserConfig } from "vite-plus";

import { isWebkitOnly } from "@hexlode/vite-config/browsers";
import { TEST_BROWSERS } from "@hexlode/vite-config/test-browser";
import { browserProject, testFiles, unitProject } from "@hexlode/vite-config/test-projects";

import { codecLicences, ENGINE_OPTIMIZE_DEPS, engineBuild } from "@hexlode/host-browser/vite";
import { env } from "#/env";
import { DOCS_INDEX } from "#/features/docs/paths";
import { GUIDES_INDEX } from "#/features/guides/paths";
import { serviceWorker } from "#/features/offline/build-plugin";
import { OFFLINE_PAGES } from "#/features/offline/pages";
import { siteFiles } from "#/features/seo/build-plugin";
import { PRERENDERED_PATHS } from "#/features/seo/files";
import { buildPublicConfig } from "#/features/usage/build-config";
import packageJson from "./package.json" with { type: "json" };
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

function appConfig(production: boolean): ViteUserConfig {
  const publicConfig = buildPublicConfig(env, { packageVersion: packageJson.version, production });
  return {
    ...shared,
    define: {
      HEXLODE_PUBLIC_CONFIG: JSON.stringify(publicConfig),
      HEXLODE_DOCS_INDEX: JSON.stringify(DOCS_INDEX),
      HEXLODE_GUIDES_INDEX: JSON.stringify(GUIDES_INDEX),
    },
    // The dev server is also opened from other devices on the tailnet, such as the T3 Code preview.
    server: { allowedHosts: [".ts.net"] },
    // The build prerenders through a preview server. An address, not `localhost`, so the server and
    // the requests to it never pick different loopbacks, as they did inside BuildKit.
    preview: { host: "127.0.0.1" },
    // Source maps for PostHog error tracking, with no comment pointing browsers at them.
    // `scripts/finish-build.ts` uploads them when it has the PostHog key, then deletes every map, so
    // no deployment serves one.
    build: { sourcemap: "hidden" },
    // The published site is the client output. The server bundle only renders the pages during the
    // build (ADR 0032).
    environments: {
      client: { build: { outDir: ".output/public" } },
      ssr: { build: { outDir: ".output/server" } },
    },
    plugins: [
      // Compiles the docs and the guides (ADR 0033).
      fumadocsMdx(),
      tailwindcss(),
      // Each page as a file at its own address: `/convert` is `convert.html`, served without a
      // trailing slash.
      tanstackStart({
        prerender: {
          enabled: true,
          autoSubfolderIndex: false,
          autoStaticPathsDiscovery: false,
          crawlLinks: false,
          failOnError: true,
        },
        pages: PRERENDERED_PATHS.map((path) => ({ path })),
      }),
      viteReact(),
      babel({ presets: [reactCompilerPreset()] }),
      codecLicences(),
      // Names the app and codec versions in step cache keys, so updates never reuse stale results.
      engineBuild(),
      siteFiles(publicConfig),
      // Writes /sw.js with every build file listed, so the app works offline after one visit.
      serviceWorker({ entry: "src/features/offline/service-worker.ts", pages: OFFLINE_PAGES }),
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

export default defineConfig(({ mode, command }) => (mode === "test" ? testConfig() : appConfig(command === "build")));
