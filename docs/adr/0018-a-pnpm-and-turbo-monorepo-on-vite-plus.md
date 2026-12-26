# A pnpm and Turbo monorepo on Vite+

Hexlode is one repository with several workspaces: the web app in `apps/web` (`@hexlode/web`), more
apps in `apps/`, shared libraries in `packages/`, and shared configuration in `tooling/`. pnpm
installs them from one lockfile, Turbo runs their tasks, and Vite+ (`vite-plus`) is the toolchain:
it builds with Vite, tests with Vitest, lints with Oxlint and formats with Oxfmt. The root
`package.json` holds only the scripts CI calls. The setup copies the Pixelact Studio monorepo, which
runs the same stack in production, with one exception: there are no git hooks and no local checks.

The same `.hexlode` contract is read by the web app, the drop-in
element and the native engine, so the pipeline format and the browser engine are
packages that several apps import. One repository keeps a change to the format and every reader of
it in one pull request.

## What each tool does

- **pnpm workspaces** (`apps/*`, `packages/*`, `tooling/*`) with a catalog in
  `pnpm-workspace.yaml` for versions several workspaces share, so React, TypeScript, Vite+ and zod
  move together. Installs wait 7 days after a release (`minimumReleaseAge`), refuse exotic
  sources below the top level and refuse a package whose publishing trust has dropped. A release
  that trips that last check for a reason already looked into is excluded by exact version
  (`trustPolicyExclude`), never by name. Renovate's security updates skip the 7-day wait, adding the
  fixed version to `minimumReleaseAgeExclude` in the same pull request, and merge on their own once
  every check passes, whatever the size of the version step. A fix that needs a transitive package
  younger than 7 days still fails and waits for a person.
- **Turbo** owns the task graph: `build`, `check-types`, `generate`, `test:unit`, `test:browser`,
  `test:e2e`, `dev`, `clean`, and the root `//#lint` and
  `//#knip`. The `transit` task carries a dependency's source changes into the hashes of
  `check-types` and the tests, so a workspace reruns only when something it imports changed. The
  remote cache is used only when CI provides `TURBO_TOKEN` and `TURBO_TEAM`. Only runs on `main`
  write it; every other run, which may run a branch's code, reads it only. With the
  `TURBO_REMOTE_CACHE_SIGNATURE_KEY` secret, runs on `main` sign what they upload and refuse
  artifacts that are not signed with it, and no other run is given the key.
- **Vite+** resolves `vite` to `@voidzero-dev/vite-plus-core` through a pnpm override. Tests import
  `vite-plus/test` and `vite-plus/test/browser`, configs import `vite-plus`, and lint rejects direct
  `vite` and `vitest` imports. Each workspace's `vite.config.ts` holds its build and its Vitest
  projects; `tooling/vite-config` holds the shared project helpers (unit and browser) and
  the browser list from `VITEST_BROWSERS`.
- **Lint rules and import boundaries** live in the root `vite.config.ts`: packages never import an
  app, `@hexlode/format` imports no other workspace, `@hexlode/core` imports only
  `@hexlode/format` and no React, and client code never imports `@hexlode/server-reports` or
  posthog-node.
- **TypeScript 7** with shared bases in `tooling/typescript-config`. The web app relaxes the
  stricter checks of the base (unchecked index access, implicit overrides and returns, verbatim
  module syntax, erasable syntax only) because its code was written without them; new packages use
  the bases as they are.
- **knip** reports unlisted dependencies and unresolved imports, and **sherif** keeps the workspace
  manifests consistent.
- Each TypeScript workspace maps `#/*` to its own `./src/*` through `package.json` `imports`.

## Consequences

- Biome, Husky and lint-staged are gone. Formatting changed from single quotes, no semicolons and
  100 columns to double quotes, semicolons and 120 columns. The first CI run reformats every file,
  and CI's autofix job commits that.
- Vite+ 0.2.9 bundled Vitest 4.1, so the web app's tests first moved back from Vitest 5 to Vitest 4.
  Vite+ 1.8.0 bundles Vitest 5.1, Oxlint 1.94, Oxfmt 0.79 and tsdown 0.23, and clears two advisories
  against 0.2.9 (GHSA-5qr3-w62x-jmwx and GHSA-587h-7wmj-h5pm). The tests run with Vitest 5's
  defaults, without the Vitest 4 compatibility settings `vp migrate` would add, so mock call
  history is cleared before each test. `@vitest/browser-playwright` and `@vitest/coverage-v8` stay
  at the exact Vitest version Vite+ bundles.
- The dormant Drizzle and Better Auth code in the web app is deleted (ADR 0006).
- The web Docker image builds from the repository root with `turbo prune @hexlode/web --docker`,
  keeping the distroless runtime of ADR 0008. A platform that builds the image itself points at
  `apps/web/Dockerfile` with the root as its context.
- A Vite+ minor release can bring a major release of a tool it bundles (1.0 brought Vitest 5), so
  every Vite+ update waits for approval like a major. The `vite` alias points at
  `@voidzero-dev/vite-plus-core`, which has its own version line (8.3.8001 for Vite+ 1.8.0); read
  it with `npm view vite-plus@<version> dependencies.vite` and move both together. Leaving
  it means restoring Vite, Vitest and a linter as separate packages and rewriting the
  `vite-plus/test` imports, which is mechanical.
- Two task runners appear in the scripts: Turbo for anything per workspace, `vp` for the scripts
  themselves. Turbo's strict environment mode drops variables a task does not declare, so a new
  variable a build or test reads goes into that task's `env` or `passThroughEnv` in `turbo.json`.
