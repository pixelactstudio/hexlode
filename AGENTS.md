# Hexlode

Hexlode is a helper website for images: quick tools and a node-based Studio that run in the browser.
The same pipelines also run in other websites and from the `hexlode` command. It is not a platform:
it has no accounts, no API and no database (ADR 0031). The repository is a pnpm and Turbo monorepo
with the web app, shared packages and a native engine in Rust.

## Before product or architecture work

- `idea.md` owns product scope and the node catalogue.
- `implementation.md` owns the phases, the active phase, the engine design and the testing rules.
  Work only on the active phase unless the user asks otherwise.
- `CONTEXT.md` is the glossary. Use its terms in code, UI text and docs.
- `docs/adr/` records decisions with their reasons. Read the matching ADR before changing the
  engine, codecs, storage, analytics, the pipeline file format, the workspace layout or the
  toolchain.

When the user changes a decision, update the document that owns it in the same change.

## Layout

- `apps/web` (`@hexlode/web`): the TanStack Start app (React 19, Vite+), React Flow, Astryx with
  Tailwind, Motion, and PostHog for analytics, error tracking and logs. It runs the browser engine
  from `@hexlode/core` and `@hexlode/host-browser`. The build prerenders every page into static
  files for Cloudflare Pages, so it has no server code (ADR 0032).
- `apps/action`: the GitHub Action, shell scripts that download a released `hexlode` binary, check
  it and run a pipeline.
- `packages/*`: shared libraries (`@hexlode/<name>`), exported as TypeScript source from
  `src/index.ts`. `@hexlode/format` and `@hexlode/sdk` are also built and published to npm.
  `tooling/typescript-config` and `tooling/vite-config`: the shared tsconfig bases and Vitest
  project helpers. `crates/*`: the Rust workspace, the native engine and the `hexlode` command.
- A pipeline file is plain JSON named `<name>.json` (ADR 0034). A new reason to refuse one goes in
  `packages/format/src/problems.ts`, in `crates/hexlode-format` and in
  `packages/conformance/checks.json`, which holds both engines to it.
- Import boundaries live in the root `vite.config.ts` and lint enforces them: packages never import
  an app, `@hexlode/format` imports no other workspace, `@hexlode/core` imports only
  `@hexlode/format` and no React.

## Checks run only in CI

Nothing runs on the local machine: no installs, builds, tests, type checks, linters, formatters,
generators or dev servers. Every check runs in GitHub Actions, and CI commits formatting fixes, lint
fixes and lockfiles back to the branch. Commit with `git -c core.hooksPath=/dev/null commit`; the
repository has no git hooks. Leave `pnpm-lock.yaml` and `Cargo.lock` to CI.

The root `package.json` scripts are what CI calls, through Turbo for anything per workspace. Vite+
(`vp`) is the toolchain: Vitest through `vite-plus/test`, Oxlint and Oxfmt configured in the root
`vite.config.ts` (ADR 0018). Read its lint rules before writing code, since nothing checks it until
CI.

## Code

- Each workspace imports its own `src/` with the `#/` prefix, mapped in its `package.json`
  `imports`, except `packages/core` and `packages/format`, which import their own files by
  relative path; `packages/core` and `packages/format` write the `.ts` extension,
  since Node also loads them unbundled. Other workspaces are imported by package name.
- Leave out what cannot be finished, and say so: no TODOs, stubs that pretend to work or
  commented-out code.
- Validate every input at the boundary (zod in TypeScript, serde plus explicit checks in Rust) and
  bound every size: bytes, pixels, items, nodes, memory and time.
- Put web domain code in `apps/web/src/features/<feature>/`. Routes compose features.
- A node's ports, settings schema and defaults go in the node catalogue in `@hexlode/format`, and
  its behaviour in `@hexlode/core`, in plain TypeScript with no React. Components subscribe to
  engine events. A node the native engine lacks is marked browser-only, with a reason, in
  `packages/conformance/support.json`.
- Run pixel work, decoding and encoding in Web Workers.
- Put a feature's limits and defaults in `constants.ts`, its contracts in `types.ts`, and its
  parsing in `validators.ts`.
- Move a helper to `apps/web/src/lib` once two features use it, and into a package once two
  workspaces use it.
- Read the environment only through the workspace's validated `env.ts`. The web app's is read while
  building; the app gets its public settings from `features/usage/public-config.ts`.
- Add a dependency to the `package.json` of the workspace that uses it. Versions shared by several
  workspaces go in the catalog in `pnpm-workspace.yaml`.
- Send analytics only through the analytics module in `apps/web/src/features/usage/`, with event
  properties limited to counts, timings, node types, settings and error codes.
- Keep words such as `analytics`, `tracking`, `telemetry` and `sentry` out of file, folder and
  package names. Content
  blockers block matching URLs, and in dev one blocked module leaves every page unhydrated.
- `apps/web/src/routeTree.gen.ts` is generated by the web app's `generate` script.
- The theme's CSS and built object (`hexlode-theme.css`, `hexlode.js` and its `.d.ts` files in
  `apps/web/src/features/theme/`) are generated too. Edit `hexlode-theme.ts`; the web app's
  `theme:build` script writes the rest.
- The docs are MDX in `apps/web/src/features/docs/content/`, built with Fumadocs (ADR 0033). A page's
  file is its address, and its folder's `meta.json` puts it in the sidebar. The guides are MDX in
  `apps/web/src/features/guides/content/`, and `paths.ts` there sets their order. The components
  both may use are in `mdx-components.ts`. A new node, option, error code or action input needs its
  line in the docs: that feature's tests check them, the samples, the pictures and the links.
- Figures and pictures in the docs and guides come from real runs. Measure again before changing one.
  The pictures are in `apps/web/public/examples/`; `docs/example-pictures.md` says how to make them.
- The share cards, app icons and favicon (`apps/web/public/og/`, `apps/web/public/icons/`,
  `apps/web/public/favicon.ico`) are generated too. Edit a page's entry in
  `apps/web/src/features/seo/constants.ts` or the template in
  `apps/web/src/features/seo/share-card.tsx`; the web app's `seo:build` script renders them
  (ADR 0010), and CI renders a card that is missing, through `generate`. A new indexable page gets an
  entry in `SEO_PAGES` and uses `pageHead` in its route. A page of the docs or a guide needs neither.
- Keep secrets in `apps/web/.env.local` or the root `.env` for `compose.yaml`.
  Every `.env.example` holds placeholders only.

## Tests

- Work test first with the `tdd` skill. Every test must fail when the behaviour it covers is
  removed.
- Assert on real output: decode the produced file and check format, dimensions, pixels and
  metadata.
- Put tests in a `__tests__/` folder beside the code they cover. The suffix picks the project:
  `.test.ts` in Node, `.browser.test.ts` in real browsers, `.e2e.test.ts` against a production build.
- Import test APIs from `vite-plus/test` and browser-mode APIs from `vite-plus/test/browser`.
- `packages/sdk/scripts/test-package.mjs` uses the packed packages in a site outside the workspace,
  `packages/sdk/consumer/`. A new export or file of the SDK gets a step there.
- Add every new node to the node pair matrix, and a node the native engine runs to a conformance
  case in `packages/conformance/cases/`.
- Rust tests follow Cargo's layout: a `#[cfg(test)]` module at the end of each file, and
  integration tests in each crate's `tests/`.

## UI

Build every screen but the docs from Astryx components, and style only with component props and token-backed
Tailwind utilities such as `bg-surface`, `text-primary` and `rounded-lg`.

- Start a new screen with `pnpm --filter @hexlode/web exec astryx build "<idea>"`, then check props
  with `astryx component <Name>`. Use `astryx search "<thing>"` when unsure a component exists.
- Use AppShell or Layout for page frames, Table or List for dense data, Card for widgets and
  settings groups, and StatusDot or Token for status.
- Set colours, type and other tokens in `apps/web/src/features/theme/hexlode-theme.ts`. Every
  colour needs a light and a dark value.
- Style the Studio canvas with the same tokens and hide the React Flow attribution.
- Nest corners: an inner corner is the outer corner minus the padding between them, such as a
  `rounded-lg` (12px) card with 8px padding around `rounded` (4px) images. Astryx maps `rounded-xl`
  to the 28px page radius, so keep it off cards.
- Animate interface elements with Motion.

## Commits

Use Conventional Commits. CI lints the commit messages and pull request titles.
