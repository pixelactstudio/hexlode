# Version 4 contract: the platform

This file is the shared design contract for the version 4 build. Every agent working on version 4
reads it first, then its own section. When the build is done, its decisions move into `idea.md`,
`implementation.md`, `CONTEXT.md` and the ADRs listed below, and this file is deleted.

## Goal

Hexlode becomes the image layer other things are built on. A pipeline is designed once in the
Studio, and the same `.hexlode` file becomes a tool for people, an uploader for websites, a command
for developers and CI, an action for AI agents, and an automation for a user's own folders.

The six ideas, referred to by number everywhere:

1. **Tool pages.** Pin the settings others may change, publish the pipeline as a tool that lives in
   its link or in the Hub.
2. **Drop.** `<hexlode-drop>`, a custom element any site embeds; images are processed on the
   visitor's device before upload.
3. **One engine everywhere.** A native Rust engine and the `hexlode` CLI, a GitHub Action, and an
   HTTP runs API.
4. **Say it.** Describe a job in words; the API composes a pipeline with Claude. Agents use the same
   pipelines through `hexlode mcp`.
5. **Autopilot.** Rules that run a pipeline on new files in a folder: in the browser while a tab is
   open, natively through `hexlode watch`.
6. **Hub and custom nodes.** Publish, browse, star and fork pipelines; custom nodes as sandboxed
   WebAssembly modules that both engines run.

## Hard rules for every agent

1. **Nothing runs locally. Ever.** Do not run `pnpm`, `npm`, `npx`, `vp`, `turbo`, `tsc`, `node`,
   `bun`, `cargo`, `rustc`, `rustup`, `docker`, `playwright`, test runners, linters, formatters,
   generators or dev servers. You read files, edit files and use git. Every check runs in GitHub
   Actions after the orchestrator pushes. The user's machine cannot take the load.
2. **Commit without hooks:** `git -c core.hooksPath=/dev/null commit -m "<conventional message>"`.
   Conventional Commits, written as the developer would write them. Never mention Claude, AI or
   agents in commits, code, comments or docs.
3. **Do not push, open pull requests, or touch other branches.** Commit on your own branch in your
   own worktree. The orchestrator merges, pushes and reads CI.
4. **Never edit `pnpm-lock.yaml` or `Cargo.lock`.** CI regenerates them (see CI). Add dependencies
   only to the `package.json` or `Cargo.toml` of the workspace that uses them, at versions released
   at least 7 days ago. Shared TypeScript versions go in the pnpm catalog.
5. **Write code that passes CI on the first run.** You cannot compile, so read before you write:
   the existing types, the call sites, and the exact API of every library you use. Installed npm
   packages can be read (read only) under `/home/dev24k/code/hexlode/node_modules`. Prefer the
   long-stable API of a library over a new one. Keep the TypeScript strict and lint clean by
   reading `vite.config.ts` rules once they exist.
6. **Tests come with the code**, in `__tests__/` beside it, written to fail when the behaviour is
   removed. Assert on real output (decoded files, dimensions, pixels, metadata, response bodies).
   They run in CI.
7. **Security first.** Validate every input at the boundary with zod (TypeScript) or serde plus
   explicit checks (Rust). Bound every size: bytes, pixels, items, nodes, memory, time. No secrets
   in code, logs or error messages. Read env only through a validated `env.ts`.
8. **Production quality.** No TODOs, no stubs that pretend to work, no commented-out code. If a part
   cannot be finished, leave it out cleanly and say so in your final report.
9. Follow `CLAUDE.md` and use the terms in `CONTEXT.md`. New terms go in your final report so the
   docs agent can add them.
10. Read the pixelactstudio monorepo at `/home/dev24k/code/pixelactstudio` (read only) for how a
    production setup is done here: tooling, CI, the API (`apps/api`), auth (`packages/auth`), the
    database (`packages/database`), testing (`packages/testing`) and `AGENTS.md`. Copy its patterns
    unless this contract says otherwise.

## Repository layout

```
apps/web                 @hexlode/web           TanStack Start app, moved from the repository root
apps/api                 @hexlode/api           Hono on Bun: auth, Hub, keys, runs, compose
apps/action              (no package)           GitHub Action, `action.yml`, runs the `hexlode` binary
packages/format          @hexlode/format        .hexlode schema, node catalogue schemas, validators,
                                                migrations, link codec, JSON Schema export
packages/core            @hexlode/core          browser engine: engine, nodes, images, codecs,
                                                file items, image input, custom-node runner
packages/host-browser    @hexlode/host-browser  worker pool, engine worker, OPFS stores,
                                                OffscreenCanvas drawing
packages/drop            @hexlode/drop          the <hexlode-drop> custom element
packages/api-contract    @hexlode/api-contract  zod route definitions shared by api and web
packages/database        @hexlode/database      Drizzle schema, migrations, client
packages/auth            @hexlode/auth          Better Auth server config and client helpers
packages/testing         @hexlode/testing       Testcontainers Postgres and test helpers
packages/conformance     @hexlode/conformance   cases and fixtures both engines must pass
tooling/typescript-config                       shared tsconfig bases
tooling/vite-config                             shared Vite+ and Vitest config helpers
crates/hexlode-format    Rust: .hexlode types, validation, migrations
crates/hexlode-codecs    Rust: decode, encode, metadata read and write
crates/hexlode-engine    Rust: graph runner, nodes, step cache, conformance runner
crates/hexlode-wasm-host Rust: wasmtime host for custom nodes
crates/hexlode-cli       Rust: the `hexlode` binary (run, validate, inspect, nodes, watch, mcp)
crates/hexlode-napi      Rust: N-API binding the API uses to run pipelines
crates/hexlode-node-sdk  Rust: SDK for writing custom nodes (wasm32-unknown-unknown)
```

Root files: `package.json` (workspace scripts only), `pnpm-workspace.yaml` (packages, catalog,
policies), `turbo.json`, `vite.config.ts` (Vite+ lint, fmt), `.node-version`, `Cargo.toml`
(Rust workspace), `rust-toolchain.toml`, `deny.toml`, `rustfmt.toml`, `renovate.json`,
`compose.yaml` (self-hosting: web, api, postgres), `AGENTS.md` and `CLAUDE.md` (`@AGENTS.md`),
`CONTEXT.md`, `idea.md`, `implementation.md`, `docs/adr/`.

Each TypeScript workspace maps `#/*` to its own `./src/*` through `package.json` `imports`, and
exports its public API from `src/index.ts` (plus named subpath exports where a consumer needs less
than everything). Internal packages export TypeScript source; there is no package build step except
for `@hexlode/drop` and `@hexlode/format`, which are also published to npm.

## Toolchain (copy pixelactstudio, with one exception)

- **Vite+ (`vite-plus`) 0.2.9** is the toolchain: Vitest through `vite-plus/test`, Oxlint and Oxfmt
  configured in the root `vite.config.ts`, the same rule set and format options as pixelactstudio
  (double quotes, semicolons, print width 120, import order). Biome is removed. `vite` resolves to
  `@voidzero-dev/vite-plus-core` through the pnpm override.
- **Turbo 2.11.10** owns the task graph: `build`, `check-types`, `test:unit`, `test:browser`,
  `test:integration`, `transit`, root `//#lint`, `//#knip`. Remote cache is optional (only when
  `TURBO_TOKEN` is present).
- **TypeScript 7.0.2**, Node `24.18.0` in `.node-version`, pnpm `11.3.0`, knip, sherif.
- `pnpm-workspace.yaml`: `apps/*`, `packages/*`, `tooling/*`, a catalog for shared versions,
  `minimumReleaseAge: 10080`, `blockExoticSubdeps: true`, `trustPolicy: no-downgrade`.
- Renovate replaces Dependabot, with pixelactstudio's rules (schedule, groups, 7-day age, majors
  need approval) plus Cargo and GitHub Actions.
- **The exception: no git hooks and no local checks.** There is no Husky and no `.vite-hooks`.
  Everything a hook did runs in CI, and CI's autofix job applies formatting and lint fixes and
  regenerates lockfiles, then commits them back to the branch.

## CI (GitHub Actions only)

Workflows in `.github/workflows/`:

- `ci.yml`, on pull requests and pushes to `main` (and `dev` if it exists):
  - **plan**: picks the tier (pull requests into `main` run Full CI) and what changed.
  - **autofix** (same-repository branches only): `pnpm install --lockfile-only`, `cargo update
--workspace` when manifests changed, `vp fmt --write`, `vp lint --fix`, `cargo fmt`. If anything
    changed it commits `chore: apply formatters and refresh lockfiles` with the GitHub token,
    dispatches `ci.yml` on the branch, and the rest of this run stops.
  - **checks**: format check, lint, knip, sherif, type check, actionlint, shellcheck, commit
    message lint, secret scan (gitleaks), Semgrep.
  - **tests**: unit (Node), browser (Vitest browser mode with Playwright Chromium), integration
    (Testcontainers Postgres).
  - **rust**: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`,
    `cargo deny check`, wasm32 build of the node SDK example.
  - **conformance**: both engines run `packages/conformance` and must agree with its support table.
  - **e2e**: production build of the web app, Playwright: the home page fits 1440 × 900 without
    scrolling, a quick tool and the Studio run on a fixture, a tool link opens in tool mode.
  - **images**: build the web and api Docker images; the api image starts against an empty
    Postgres and answers `/health`.
- `nightly.yml`, `release.yml` (Release Please for the monorepo, Docker images to GHCR, npm
  packages, Rust binaries for Linux, macOS and Windows on x64 and arm64, the Action tag),
  `codeql.yml`, `pr-title.yml`.
- Runners are GitHub-hosted `ubuntu-24.04` and `ubuntu-24.04-arm` (the repository is public, so
  they are free), not Blacksmith. Actions are pinned to commit SHAs with a version comment.

Root scripts in `package.json` exist for CI to call (`build`, `check-types`, `lint`, `format`,
`knip`, `test:unit`, `test:browser`, `test:integration`, `test:e2e`, `db:generate`). Nobody runs
them locally.

## Engines and parity

- **Browser engine**: `@hexlode/core` with `@hexlode/host-browser`. Unchanged behaviour.
- **Native engine**: the Rust crates. Same `.hexlode` semantics: item types, ports, compatibility
  and skipping rules (ADR 0003), combining nodes (ADR 0011), documents (ADR 0012), naming, output
  delivery.
- `@hexlode/format` owns the contract both engines read: the pipeline file schema and every node's
  type, ports, settings schema, defaults and description (the node catalogue). `@hexlode/core` node
  definitions import their settings schema from it. `format` exports a JSON Schema
  (`schema/pipeline.schema.json`, `schema/nodes/*.schema.json`) that CI regenerates and diffs.
- `packages/conformance/cases/<case>/case.json` names a pipeline file, input fixtures and expected
  outputs: path, format, width, height, metadata facts, optional pixel checks with a tolerance.
  `packages/conformance/support.json` lists every node type and whether each engine supports it.
  Both engines run every case for the nodes they support; a node the native engine lacks must be
  listed there with a reason. Byte-identical output is not required.

## Pipeline file version 2

`PIPELINE_FILE_VERSION` becomes 2, with a migration from 1. New optional top-level fields:

- `tool`: `{ title, description?, pinned: [{ node: <node id>, setting: <setting key>, label? }] }`
  for idea 1.
- `requires`: `{ customNodes: [{ id, sha256 }] }` for idea 6, listing the WASM modules the pipeline
  uses. A custom node's type is `custom:<sha256>`.

## API (`apps/api`)

- Bun runtime in production and the nightly e2e; Vitest on Node runs its tests (pixelactstudio ADR
  0024). Hono with `@hono/zod-openapi`; routes defined in `@hexlode/api-contract`; OpenAPI document
  at `/openapi.json`.
- Errors are `{ error: { code, message, details? } }` with status 400, 401, 403, 404, 409, 413, 429,
  500 or 503. Every response body is parsed through an explicit public schema.
- Better Auth (`@hexlode/auth`) with the Drizzle adapter: GitHub and Google sign-in, passkeys, and
  API keys (the `apiKey` plugin) for the CLI and the runs API. Session cookies are host-only on the
  API host; the web app calls the API with credentials and a strict CORS allowlist.
- Drizzle and PostgreSQL 17 (`@hexlode/database`). Migrations come only from `drizzle-kit generate`
  in CI and run at API container start. ADR 0006 (dormant database) is superseded.
- Routes (`/v1`): Hub pipelines (list with search and cursor, get, create, update, archive, star,
  unstar, fork), Hub custom nodes (list, get, upload module, archive, download module by sha256), API keys
  (list, create, revoke), runs (`POST /v1/runs`, multipart pipeline plus files, returns a zip; off
  unless `HEXLODE_RUNS_ENABLED=true`), compose (`POST /v1/compose`, prompt plus optional current
  pipeline, returns a validated pipeline; off unless `ANTHROPIC_API_KEY` is set). `/health`.
- Limits live in `constants.ts`: body sizes, files per run, pixels per image, pipeline size, nodes
  per pipeline, compose prompts per user per day, rate limits per key and per IP.
- The runs API calls the native engine through `crates/hexlode-napi`, in a bounded worker pool
  with per-run timeouts and memory limits.

## Web (`apps/web`)

- Works with no API: without `VITE_API_URL` the Hub, sign-in and Say it are hidden, and everything
  else works on the device as today.
- Idea 1: a pin toggle on each setting in the Studio inspector, a tool title and description, Share
  as a tool (link) and Publish to the Hub. A tool link opens in tool mode: drop area, pinned
  settings, Run, Open in the Studio.
- Idea 4: a Describe box in the Studio that calls `/v1/compose` and applies the result as one
  undoable change.
- Idea 5: an Autopilot page: rules of source folder, pipeline and output folder, run on new files
  while the tab is open (File System Access API, handles kept in IndexedDB, Chromium only with a
  clear message elsewhere).
- Idea 6: `/hub`, `/hub/$slug`, `/account` (sign-in, API keys), custom nodes in the node library.

## Custom nodes (idea 6)

A custom node is a WebAssembly module with **no imports** and these exports:

- `memory`
- `hexlode_abi_version() -> i32`, returns `1`
- `hexlode_alloc(len: i32) -> i32`, `hexlode_free(ptr: i32, len: i32)`
- `hexlode_manifest() -> i64`: pointer in the high 32 bits, length in the low 32 bits, of a UTF-8
  JSON manifest `{ name, version, description, settings: <JSON Schema> }`
- `hexlode_process(settings_ptr, settings_len, width, height, rgba_ptr, rgba_len) -> i64`: pointer
  and length of the output, an 8-byte header (width and height as little-endian u32) followed by
  RGBA8 pixels; a negative value is an error code.

Hosts reject modules with imports, over 4 MB, or with more than 512 MB of memory, and bound run
time (wasmtime fuel or epochs natively, a Worker with a timeout in the browser). Modules are
content-addressed by SHA-256.

## ADR numbers

Each owner writes its ADR in `docs/adr/` in the existing style (short, decision first, then why,
then the costs):

| ADR  | Title                                                                    | Owner        |
| ---- | ------------------------------------------------------------------------ | ------------ |
| 0018 | A pnpm and Turbo monorepo on Vite+                                       | monorepo     |
| 0019 | Checks run only in GitHub Actions                                        | ci           |
| 0020 | A native engine in Rust, held to the browser engine by conformance cases | rust-engine  |
| 0021 | Native codecs                                                            | rust-codecs  |
| 0022 | The API: Hono on Bun, Better Auth and Drizzle                            | api          |
| 0023 | Custom nodes are sandboxed WebAssembly                                   | custom-nodes |
| 0024 | Server runs are opt-in                                                   | api-features |
| 0025 | Say it composes pipelines with Claude                                    | api-features |
| 0026 | Tool pages pin settings in the pipeline file                             | web-tools    |
| 0027 | Drop processes images before upload                                      | drop         |
| 0028 | Autopilot                                                                | web-tools    |
| 0029 | MCP lives in the CLI                                                     | cli          |
