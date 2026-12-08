import { existsSync, readFileSync } from 'node:fs'
import babel from '@rolldown/plugin-babel'
import { sentryTanstackStart } from '@sentry/tanstackstart-react/vite'
import tailwindcss from '@tailwindcss/vite'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig, type Plugin, type ViteUserConfig } from 'vite-plus'

import { isWebkitOnly } from '@hexlode/vite-config/browsers'
import { TEST_BROWSERS } from '@hexlode/vite-config/test-browser'
import { browserProject, testFiles, unitProject } from '@hexlode/vite-config/test-projects'

import { engineBuild } from '#/features/engine/build-plugin'
import { serviceWorker } from '#/features/offline/build-plugin'
import { OFFLINE_PAGES } from '#/features/offline/pages'
import { browserMemory, writeReport } from './vitest.commands.ts'

/** jSquash loads its WebAssembly with `new URL(..., import.meta.url)`, which pre-bundling breaks. */
const JSQUASH_PACKAGES = [
  '@jsquash/avif',
  '@jsquash/jpeg',
  '@jsquash/jxl',
  '@jsquash/oxipng',
  '@jsquash/png',
  '@jsquash/qoi',
  '@jsquash/resize',
  '@jsquash/webp',
]

/**
 * Where the HEIC decoder's source is, as the LGPL asks (ADR 0016). libheif-js packs the build of
 * libheif-emscripten with the same version, which runs libheif's own build-emscripten.sh; that
 * script names the libde265 version it compiles in.
 */
function libheifNotice() {
  const { version } = JSON.parse(readFileSync('node_modules/libheif-js/package.json', 'utf8'))
  return [
    `Hexlode decodes HEIC and HEIF photos with libheif and its libde265 HEVC decoder, both under`,
    `the GNU Lesser General Public License 3.0, compiled to WebAssembly by libheif-js ${version}.`,
    'They are served as separate files (libheif.js and libheif.wasm) and loaded only when a HEIC',
    'image is opened, so they can be replaced with another build of the same library.',
    '',
    'Source code:',
    `  libheif-js         https://github.com/catdad-experiments/libheif-js/tree/${version}`,
    `  libheif build      https://github.com/catdad-experiments/libheif-emscripten/tree/v${version}`,
    `  libheif            https://github.com/strukturag/libheif/tree/v${version}`,
    `  libde265 version   https://github.com/strukturag/libheif/blob/v${version}/build-emscripten.sh`,
    '  libde265           https://github.com/strukturag/libde265',
  ].join('\n')
}

/**
 * Ships every codec's licence with the app, as ADRs 0002 and 0016 require, at
 * /licenses/jsquash.txt: the jSquash codecs, then libheif.
 */
function codecLicences(): Plugin {
  return {
    name: 'hexlode:codec-licences',
    apply: 'build',
    generateBundle() {
      if (this.environment?.name !== 'client') return
      const section = (path: string) =>
        `==> ${path.replace('node_modules/', '')} <==\n\n${readFileSync(path, 'utf8')}`
      const jsquash = JSQUASH_PACKAGES.flatMap((name) =>
        [`node_modules/${name}/LICENSE`, `node_modules/${name}/codec/LICENSE.codec.md`]
          .filter((path) => existsSync(path))
          .map(section),
      )
      const libheif = section('node_modules/libheif-js/libheif-wasm/LICENSE')
      this.emitFile({
        type: 'asset',
        fileName: 'licenses/jsquash.txt',
        source: [
          'Hexlode encodes and decodes images with jSquash codecs, and decodes HEIC with libheif.',
          ...jsquash,
          libheifNotice(),
          libheif,
        ].join('\n\n'),
      })
    },
  }
}

/**
 * Playwright's WebKit build fails every OPFS call with UnknownError, so a WebKit-only run skips
 * the suites that need OPFS. Chromium and Firefox run them; WebKit still runs codecs and metadata.
 */
const OPFS_SUITES = [
  'src/features/engine/__tests__/opfs.browser.test.ts',
  'src/features/engine/__tests__/pool-host.browser.test.ts',
  'src/features/runs/__tests__/run-controller.browser.test.ts',
  'src/features/runs/__tests__/run-results.browser.test.ts',
  'src/features/studio/__tests__/studio-session.browser.test.ts',
]

/** Options the app and its tests share. */
const shared = {
  resolve: { tsconfigPaths: true },
  // libheif-js ships a CommonJS loader, which must be pre-bundled. Listing it keeps a first run
  // from finding it late and reloading the page while tests or the app are running.
  optimizeDeps: {
    exclude: JSQUASH_PACKAGES,
    include: ['libheif-js/libheif-wasm/libheif.js'],
  },
  worker: { format: 'es' },
} satisfies ViteUserConfig

function appConfig(): ViteUserConfig {
  return {
    ...shared,
    // The dev server is also opened from other devices on the tailnet, such as the T3 Code preview.
    server: { allowedHosts: ['.ts.net'] },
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
      serviceWorker({ entry: 'src/features/offline/service-worker.ts', pages: OFFLINE_PAGES }),
      // Last, as Sentry's guide asks. Uploads source maps when SENTRY_AUTH_TOKEN, SENTRY_ORG and
      // SENTRY_PROJECT are set at build time, then deletes them from the output. The tunnel sends
      // browser reports through this server, at a path generated per build, past content blockers.
      sentryTanstackStart({ tunnelRoute: true, telemetry: false }),
    ],
  }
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
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/**/__tests__/**',
          'src/routeTree.gen.ts',
          'src/features/theme/hexlode.js',
          'src/**/*.d.ts',
        ],
        reporter: ['text-summary', 'lcov', 'json-summary'],
        // Floors a few points under current coverage, so it cannot quietly drop. Raise them as it grows.
        thresholds: { statements: 55, branches: 40, functions: 45, lines: 55 },
      },
      projects: [
        unitProject(),
        {
          extends: true,
          test: {
            // Drives the production build in Chromium through Playwright. Build the app first.
            name: 'e2e',
            environment: 'node',
            include: testFiles('e2e'),
            // Generous, so a busy machine slows the first visit's downloads without failing them.
            testTimeout: 180_000,
            hookTimeout: 300_000,
          },
        },
        browserProject({
          name: 'scale',
          include: testFiles('scale'),
          testTimeout: 60 * 60_000,
          commands: { browserMemory: () => browserMemory(), writeReport },
        }),
        browserProject({
          name: 'browser',
          include: testFiles('browser'),
          exclude: isWebkitOnly(TEST_BROWSERS) ? OPFS_SUITES : [],
          testTimeout: 60_000,
        }),
      ],
    },
  }
}

export default defineConfig(({ mode }) => (mode === 'test' ? testConfig() : appConfig()))
