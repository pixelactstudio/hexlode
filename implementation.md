# Hexlode implementation plan

> Updated: 2026-12-09
> Product: [idea.md](./idea.md). Vocabulary: [CONTEXT.md](./CONTEXT.md). Decisions: [docs/adr/](./docs/adr/).

## Goal

Version 1 was the complete local product: the home page, six quick tools, pipeline tools, and the
Studio with all 33 nodes from the catalogue in [idea.md](./idea.md). It ships in three phases. Phase 1
builds the whole application and node batch 1. Phases 2 and 3 only add node batches 2 and 3. Each
phase is deployable and passes its exit gate before the next phase starts.

Version 2 added phases 4 to 7 on top of version 1. They made the pipeline easy to share and find,
kept the app working offline, and opened the photos people actually have. Phase 7 (Remove
background) was removed in version 3.

Version 3 cuts Hexlode down to two things, the tools and the Studio, and makes the Studio better.

Version 4 turns Hexlode into a platform. A pipeline is designed once in the Studio, and the same
`.hexlode` file becomes a tool for people, an uploader for websites, a command for developers and
CI, an action for AI agents, and an automation for a user's own folders.

Active phase: **Version 4**. Phases 1 to 6 and version 3 are built and pass their exit gates.

## Phase 1: the application and node batch 1

### Cleanup

1. Remove the old canvas UI, recipe dialog, privacy modes (Private Session and Airgap), Codec
   Tournament, macro presets and debugger.
2. Keep code that fits the new engine: input validation, the worker message protocol, the serial
   batch queue and streaming ZIP output. Move each piece into the new layout when the engine
   needs it.
3. Remove the MCP demo (`src/routes/mcp.ts`, `src/mcp-todos.ts`, `src/utils/mcp-handler.ts`).
4. Keep Drizzle and Better Auth compiling and unused
   ([ADR 0006](./docs/adr/0006-dormant-database-and-accounts.md)).

### Foundation

5. Replace `node:test` with Vitest, with browser mode on Playwright Chromium for worker, OPFS and
   codec tests.
6. Set up PostHog as described in Analytics below, and add the privacy page.
7. Add a Dockerfile and deploy on Dokploy. CI publishes the image to GHCR, and the server reads
   the public `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` from its environment at runtime
   ([ADR 0008](./docs/adr/0008-one-image-configured-at-runtime.md)).

### Engine

8. Pipeline model, node definitions with accepts and produces, compatibility checks, worker pool,
   cancellation and estimates.
9. jSquash codecs, loaded per format on first use.
10. Step cache in OPFS with the 5 GB budget, and incremental runs.
11. Output storage in OPFS and ZIP or folder delivery.
12. Live previews on a sample image.

### Application

13. Home page and the six quick tools: Convert, Compress, Resize, Crop, Rotate, Strip metadata.
    Version 3 replaced the marketing home page with a plain list of tools (`apps/web/src/features/tools/`);
    interface motion uses Motion (`motion/react`). The site frame lives in the root route. The
    Hexlode theme in `apps/web/src/features/theme/`, with dark, light and system colour modes and a
    self-hosted Figtree font.
14. Studio: node library with every category, drag, search, category filter and a folded rail,
    inspector, template picker, live previews, run statistics on nodes and connections, undo and
    redo, right-click menus, a per-tab draft that survives a reload, narrow-screen message.
15. Save in browser storage, `.hexlode` export and import, pipeline tools.
16. Search and sharing: page titles and descriptions written for the searches in
    `apps/web/src/features/seo/constants.ts`, canonical links, Open Graph and X cards with a share card
    per page, structured data, `/robots.txt`, `/sitemap.xml` and `/manifest.webmanifest`.
    Every deployment but production asks not to be indexed. See ADR 0010.

### Node batch 1

17. Files, Filter, Inspect, Resize, Crop, Rotate / Flip, Strip metadata, Convert, Compress to size,
    Optimize PNG, Rename, Output, Compare.

A template appears in the template picker once all its nodes exist. Phase 1 ships Web-ready photos,
Photos for email, Remove location, Square thumbnails, WebP and AVIF, and Blank.

### Exit gate

- The app starts from a fresh clone with no `.env.local`.
- Every quick tool and template runs on real JPEG, PNG, WebP, AVIF, JPEG XL and QOI fixtures.
- A batch of 500 generated 12-megapixel images completes without memory growing with batch size.
- Changing a node's setting and running again executes only that node and the nodes after it.
- A `.hexlode` file round-trips without changes.
- The node pair matrix passes (see Testing).
- `pnpm validate` passes and the app runs in the Docker image.

## Phase 2: node batch 2

Auto-trim, Pad / Extend, Pixel-art upscale, Split / Tile, Adjust, Filters, Sharpen / Blur,
Background, Text watermark, Image watermark, Border / Rounded corners, Deduplicate. Adds the
Watermark and compress and Instagram carousel templates.

Exit gate: each node has output tests on real fixtures, the node pair matrix passes with the new
nodes, and the new templates run end to end.

Deduplicate is a combining node with two outputs, Unique and Duplicates, and passes items on by
reference ([ADR 0011](./docs/adr/0011-combining-nodes-pass-inputs-by-reference.md)). Image
watermark logos are kept in the pipeline itself, at most 512 KB; an SVG logo is drawn to a PNG
when it is chosen, because workers cannot draw SVG. Text is drawn with an OffscreenCanvas and
blended with the engine's own compositing.

## Phase 3: node batch 3

Best format, Responsive set, Favicon / App icons, Placeholder, Palette, Contact sheet, Images to
PDF, Set copyright / author. Adds the Responsive image set template.

Exit gate: same as phase 2, plus tests for nodes that change the item count (one image to many,
many images to one) and nodes that produce data or documents.

Output and Rename take every kind of item; the other nodes take images. Favicon / App icons makes
an ICO file, which is a document ([ADR 0012](./docs/adr/0012-ico-files-are-documents.md)), and puts
each image's icons in a folder named after it. Live previews show the text of data items, such as
a palette or a snippet, in the inspector.

## Phase 4: pipelines people can share

1. Pipeline links. The Studio and every pipeline tool page copy a link that carries the whole
   pipeline after `#`, compressed. The part after `#` never reaches the server. Opening the link
   shows the pipeline tool page with Save and Open in the Studio. A pipeline too large for a link
   offers its `.hexlode` file instead.
2. Built-in tools: pipeline tools that ship with Hexlode at `/tools/<slug>`, rendered on the
   server, each with an entry in `SEO_PAGES`, a share card and a place in the sitemap. Only jobs
   people search for by name and repeat; the list and the reason for each entry live in
   `apps/web/src/features/built-in-tools/`. A built-in tool can show the settings of a few chosen nodes.
3. The run event carries how many times a saved pipeline has run.

Exit gate: every template survives a pipeline link unchanged, a damaged link shows a clear message,
every built-in tool runs end to end on real fixtures and is in the sitemap, and the run count rises
by one per run of a saved pipeline.

## Phase 5: offline and installable

1. A service worker caches the built scripts, styles, fonts and codec WASM after the first visit,
   with the main pages. A Vite plugin writes `/sw.js` from the client build, in production builds
   only. Pages load from the network first and fall back to their cached copy offline, or to the
   app shell, `/app-shell`, a route the server renders without its page. A badge shows when the app
   is offline ([ADR 0015](./docs/adr/0015-service-worker-for-offline-use.md)).
2. File handlers, the `/open` page and the Android share target shipped in version 2 and were
   removed in version 3: they served few people and special-cased every tool page.

Exit gate: a browser test loads a quick tool and the Studio offline after one online visit, and
the privacy page explains the cache.

## Phase 6: HEIC input

HEIC and HEIF photos open wherever other images do, through a WASM decoder loaded on first use in
the worker. Hexlode decodes HEIC but does not write it
([ADR 0016](./docs/adr/0016-heic-decoder.md)).

1. libheif with libde265, compiled to WebAssembly by `libheif-js`, decodes the primary image. Its
   loader and `.wasm` are separate files Hexlode serves, credited on the codec licences page.
2. libheif applies `irot`, `imir` and `clap`, so pixels come out upright and the header reader
   reports the size after them. Reading HEIC metadata sets the EXIF orientation tag to 1, so
   nothing turns the photo a second time.
3. EXIF, XMP and the colour profile are read with the same HEIF code as AVIF, and edited in place.
4. A HEIC image that must be written in its own format becomes JPEG, or PNG when it has
   transparency, with a run warning.
5. HEIC joins the formats in item types, the Files node, file intake, the file picker, the drop
   area, the Filter node's format rule, the home page and the Convert copy.
6. The list of added files draws previews of HEIC, JPEG XL and QOI files in a worker, since
   browsers other than Safari cannot show them.

Exit gate: iPhone-style photos (grid tiles, `irot` rotation with an EXIF orientation, GPS, a
Display P3 profile, transparency) decode with the right dimensions, orientation and metadata, and
the node pair matrix passes with HEIC fixtures.

## Version 3: tools and the Studio

1. Removed: Remove background with its model, ONNX Runtime and `/models/` route (ADR 0017 is
   superseded); the file handlers, the `/open` page and the Android share target; the marketing
   home page with its GSAP scenes (ADR 0009 is superseded).
2. The home page is a plain list of every tool in four groups (`apps/web/src/features/tools/`), the top bar
   holds Tools and the Studio, the footer is one line, and tool pages share one frame without tabs,
   eyebrows or step numbers.
3. Correctness: step cache files are written whole or not at all and keyed by app and codec
   versions; AVIF and QOI outputs are turned upright; a crashed worker fails only its own items;
   saved pipelines survive other tabs and unreadable storage; pipeline links stay out of analytics
   and error reports; robots.txt lets crawlers reach the built-in tools; an old tab keeps its
   build's files after a deploy.
4. Speed: run statistics publish once per frame without deep copies; moving nodes neither renders
   previews nor re-reads image headers; the worker pool stays alive between runs; the canvas
   rebuilds only the nodes that changed.
5. Studio: several nodes can be selected, copied and pasted; quick add opens at the pointer when a
   connection is dropped on empty canvas or Tab is pressed; a node dropped on a connection is
   inserted into it; tidy layout, minimap and keyboard nudging; the Viewer shows a node's output at
   full preview size with zoom, compare and diff; the sample strip picks the sample; the results
   drawer lists what each Output saved; connections and nodes show a run as it happens.

Exit gate: `pnpm validate` passes, the node pair matrix passes without Remove background, and the
home page fits a 1440 × 900 screen without scrolling.

## Version 4: the platform

Version 4 is delivered by area. Items marked **in progress** are decided but not yet in the tree.

### Monorepo and toolchain

1. One pnpm and Turbo monorepo on Vite+ ([ADR 0018](./docs/adr/0018-a-pnpm-and-turbo-monorepo-on-vite-plus.md)).
   The web app moved from the repository root to `apps/web`. Workspaces:

   | Path                                                  | Package                 | What it holds                                                                                |
   | ----------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------- |
   | `apps/web`                                            | `@hexlode/web`          | The TanStack Start app.                                                                      |
   | `apps/api`                                            | `@hexlode/api`          | Hono on Bun: accounts, the Hub, API keys, Say it, server runs.                               |
   | `apps/action`                                         |                         | The GitHub Action that runs a pipeline with the `hexlode` command.                           |
   | `packages/format`                                     | `@hexlode/format`       | The pipeline file, the node catalogue, the link codec and the JSON Schema. Published to npm. |
   | `packages/core`                                       | `@hexlode/core`         | The browser engine, node behaviour, images, codecs and the custom node runner.               |
   | `packages/host-browser`                               | `@hexlode/host-browser` | The worker pool, the engine worker and the OPFS stores.                                      |
   | `packages/drop`                                       | `@hexlode/drop`         | `<hexlode-drop>`. Published to npm.                                                          |
   | `packages/api-contract`                               | `@hexlode/api-contract` | The API's routes as zod schemas, shared by the API and the web app.                          |
   | `packages/database`                                   | `@hexlode/database`     | The Drizzle schema, migrations and client.                                                   |
   | `packages/auth`                                       | `@hexlode/auth`         | Better Auth's server configuration and client helpers.                                       |
   | `packages/testing`                                    | `@hexlode/testing`      | Testcontainers Postgres and test helpers.                                                    |
   | `packages/conformance`                                | `@hexlode/conformance`  | The conformance cases and fixtures.                                                          |
   | `tooling/typescript-config`, `tooling/vite-config`    |                         | Shared tsconfig bases and Vitest project helpers.                                            |
   | `crates/hexlode-format`, `-codecs`, `-engine`, `-cli` |                         | The native engine and the `hexlode` command.                                                 |
   | `crates/hexlode-wasm-host`, `-node-sdk`               |                         | The native custom node host (wasmtime) and the SDK for writing custom nodes in Rust.         |
   | `crates/hexlode-napi`                                 |                         | The native engine as a Node-API addon, for server runs.                                      |

2. Every check runs in GitHub Actions; nothing runs on a developer's machine and there are no git
   hooks. CI's autofix job formats, fixes lint, regenerates generated files and refreshes the
   lockfiles, then commits the result to the branch
   ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
3. Renovate replaces Dependabot for npm, Cargo and GitHub Actions, weekly, with a 7-day release
   age. Actions are pinned to commit SHAs.
4. Release Please releases each component on its own: the web app (`v<version>`), the API
   (`api-v<version>`), `@hexlode/format` and `@hexlode/drop` to npm, and the `hexlode` binaries for
   Linux (musl), macOS and Windows on x64 and arm64.

### The native engine and conformance

5. A native engine in Rust reads, checks and migrates pipeline files and links and runs them
   (`crates/hexlode-format`, `crates/hexlode-engine`), with the browser engine's semantics
   ([ADR 0020](./docs/adr/0020-a-native-engine-in-rust-held-to-the-browser-engine-by-conformance-cases.md)).
   It runs every built-in node type. Where its output can differ slightly from the browser's
   (resizing filters, text drawn with its bundled Poppins font), `packages/conformance/support.json`
   says how.
6. Native codecs decode and encode the web app's formats, and read, strip and set metadata in
   place, in `crates/hexlode-codecs` ([ADR 0021](./docs/adr/0021-native-codecs.md)).
7. The `hexlode` command (`crates/hexlode-cli`): `run`, `validate`, `nodes`, `inspect`, `watch` and
   `mcp`.
8. Conformance cases in `packages/conformance/cases/` hold both engines to the same output. Both
   engines run every case whose nodes they support, and fail when `support.json` disagrees with
   their registry.

### The API, accounts and the Hub

9. `apps/api`: Hono on Bun, Better Auth, and Drizzle on PostgreSQL 17
   ([ADR 0022](./docs/adr/0022-the-api-hono-on-bun-better-auth-and-drizzle.md)). It serves `/v1`,
   `/api/auth/*`, `/health` and `/openapi.json`. Bun runs it in production; its tests run in
   Vitest on Node. Every error is `{ error: { code, message,
   details? } }`, and every response body is parsed through a public schema. Limits live in
   `packages/api-contract/src/constants.ts` and `apps/api/src/constants.ts`.
10. Accounts: GitHub and Google sign-in and passkeys. No email and password.
11. API keys (`/v1/keys`): list, create and revoke, at most 20 per user, from the Account page.
12. The Hub: pipelines (list with search and a cursor, get, publish, update, archive, star, unstar,
    fork) and custom nodes (list, get, upload, archive, download the module by its SHA-256). Both
    lists take `scope=mine` for the caller's own, archived ones included. A Hub pipeline is public
    or unlisted.
13. Web: `/hub`, `/hub/$slug` with Star and Fork, `/account` with sign-in, API keys and the
    person's custom nodes (upload and archive), and Publish to the Hub in the Studio. A Hub
    pipeline that uses custom nodes shows each by its manifest's name and opens in the Studio or
    as a tool with its `requires`. Without `VITE_API_URL` the web app hides the Hub, sign-in
    and Describe, and everything else works on the device as before.

### Custom nodes

14. A custom node is a WebAssembly module with no imports, run through custom node ABI version 1
    ([ADR 0023](./docs/adr/0023-custom-nodes-are-sandboxed-webassembly.md)). Pipeline file version
    2 lists the modules it needs under `requires.customNodes`, and a node's type is
    `custom:<sha256>`. The browser engine runs them, the API checks uploads, and the web app adds
    Hub custom nodes to the node library and caches their modules in IndexedDB.
15. `crates/hexlode-wasm-host` runs custom nodes natively with wasmtime, bounded by fuel, a memory
    limiter and the same size limits as the browser, and `crates/hexlode-node-sdk` writes custom
    nodes in Rust for `wasm32-unknown-unknown`. The account page uploads and archives custom nodes.
    The native engine runs `custom:<sha256>` nodes through the host: the CLI takes modules with
    `--custom-node` or downloads them from a Hub given with `--hub`, checking each against its
    SHA-256, and server runs read them from the Hub's database. Every host refuses a module whose
    memory declares no maximum of at most 512 MB.

### Say it

16. `POST /v1/compose` composes a pipeline from a description with Claude and checks the answer
    with `@hexlode/format` ([ADR 0025](./docs/adr/0025-say-it-composes-pipelines-with-claude.md)).
    It is off unless `ANTHROPIC_API_KEY` is set, and each user has 30 prompts a day.
17. The Studio's Describe box sends the description and the open pipeline, and applies the answer
    as one undoable change.

### Tool pages

18. Pipeline file version 2, migrated from version 1 on import, has an optional `tool`: a title, a description and pinned settings
    ([ADR 0026](./docs/adr/0026-tool-pages-pin-settings-in-the-pipeline-file.md)). The Studio pins
    settings in the inspector and edits the title and description in the Tool page dialog. Share
    as a tool copies a pipeline link that opens in tool mode.

### Drop

19. `@hexlode/drop` publishes `<hexlode-drop>`, a form field that runs a pipeline on the visitor's
    device before upload ([ADR 0027](./docs/adr/0027-drop-processes-images-before-upload.md)). The
    Studio copies the HTML that embeds the open pipeline with Drop. Drop runs built-in nodes only
    and needs an Output node, so the Studio's menu item is disabled, with the reason, for any
    other pipeline.

### Autopilot

20. `/autopilot` keeps rules of a source folder, a saved pipeline and an output folder, and runs
    new files while the tab is open, in Chromium only
    ([ADR 0028](./docs/adr/0028-autopilot.md)).

### Server runs, watch mode, MCP and the GitHub Action

21. Server runs ([ADR 0024](./docs/adr/0024-server-runs-are-opt-in.md)). `POST /v1/runs` takes a
    pipeline and up to 20 files as multipart and returns a ZIP of the outputs and a `report.json`.
    It is off unless `HEXLODE_RUNS_ENABLED=true`, needs a session or an API key, and runs the
    native engine through a Node-API addon (`crates/hexlode-napi`) with two run slots per process,
    one per caller, a 60-second timeout and an hourly limit per caller. A full pool answers 503
    with `Retry-After` instead of queueing.
22. `hexlode watch` runs a pipeline on new and changed files in a folder, the native side of
    Autopilot. It waits for each file to settle, keeps a state file so a restart does not repeat
    work, and refuses an output folder inside the watched folder unless it is excluded.
23. `hexlode mcp` is an MCP server inside the CLI, on stdio, so AI agents run the same pipelines
    ([ADR 0029](./docs/adr/0029-mcp-lives-in-the-cli.md)). It reads and writes only inside the
    folders given with `--allow`. `hexlode inspect` reports an image's format, size, orientation
    and metadata.
24. The GitHub Action in `apps/action` downloads a released `hexlode` binary, checks its SHA-256
    and runs a pipeline on files in the repository. **In progress:** a CI test, which needs the
    first CLI release.

25. End-to-end tests against the production build: the home page fits 1440 × 900 without
    scrolling, a quick tool and the Studio run on a fixture and offer the result for download, a
    tool link opens in tool mode with its pinned settings, and the app works offline after one
    visit. They run without `VITE_API_URL`.

Exit gate: CI passes on `main` with every job, including the Rust job, both conformance runners and
both Docker images; the API image starts against an empty Postgres and answers `/health`; the end
to end tests show that the home page fits 1440 × 900 without scrolling, that a quick tool and the
Studio run on a fixture, and that a tool link opens in tool mode. The in-progress items close
before version 4 is released.

## Engine design

- Hexlode has two engines that read the same pipeline file. The browser engine (`@hexlode/core`
  run by `@hexlode/host-browser`) is the reference and runs the web app and Drop. The native engine
  (the Rust crates) runs the CLI and, later, server runs. They share data, not code: the pipeline
  file format, the fixtures and the expected outputs of the conformance cases in
  `packages/conformance`. Byte-identical output is not required; a case checks format, size,
  metadata facts and sampled pixels with a tolerance
  ([ADR 0020](./docs/adr/0020-a-native-engine-in-rust-held-to-the-browser-engine-by-conformance-cases.md)).
  The rest of this section describes the browser engine; the native engine follows the same rules
  except where ADR 0020 lists a cost.
- A pipeline is a directed graph without cycles. Items flow through it one by one, so an item can
  reach the last node while later items are still at the first node.
- Nodes that combine items (Contact sheet, Images to PDF, Deduplicate) wait until every upstream
  item has arrived. A combining node that passes items on unchanged returns them by reference, so
  it never holds the batch ([ADR 0011](./docs/adr/0011-combining-nodes-pass-inputs-by-reference.md)).
- Decoding happens at most once per item, the first time a node needs pixels; nodes that only read
  headers or metadata (Filter by format, Inspect, Rename, Strip metadata) never decode. Nodes pass
  pixels between them. Encoding happens at Convert, Compress to size and Optimize PNG, and at
  the nodes that make finished files: Best format, Responsive set, Favicon / App icons and Contact
  sheet. An image that reaches Output without an encoding node keeps its source format, and its
  original bytes when nothing changed its pixels. HEIC is decoded but never encoded, so a HEIC
  image whose pixels changed is saved as JPEG, or PNG when it has transparency, with a warning
  ([ADR 0016](./docs/adr/0016-heic-decoder.md)).
- Metadata is rewritten in the container without re-encoding for JPEG, PNG, WebP and JPEG XL.
  AVIF and HEIC metadata is read and can be removed in place but not added; QOI holds none. The run reports
  a warning when a format cannot keep metadata. Encoding to AVIF or QOI, which cannot keep the
  orientation tag, turns the pixels upright first.
- Each source item travels through the whole pipeline inside one worker, so pixels never cross
  threads. The pool admits as many items as it has workers, which bounds memory by pool size, not
  batch size. Combining nodes spill their inputs to OPFS and run after everything upstream is done.
- Items carry their metadata. Encoders write it back where the format supports it. Strip metadata is
  the only node that removes metadata; when an encoder cannot keep metadata, the run reports a
  warning.
- A worker pool runs the tasks. The pool size depends on CPU cores and the memory estimate of the
  largest item in flight.
- An item a node cannot accept skips that branch
  ([ADR 0003](./docs/adr/0003-items-skip-branches-they-cannot-enter.md)).
- The step cache stores each node's last results in OPFS, keeping the encoded form of an item
  instead of its pixels when both exist. Nodes that only change metadata or names store a reference
  to their input instead of a copy. The cache key combines the node's settings
  and the cache keys of its inputs, so a settings change invalidates that node and every node after
  it ([ADR 0004](./docs/adr/0004-opfs-for-outputs-and-step-cache.md)). It also names the app
  version and the installed codec versions, so the cache, which outlives updates, never returns
  results of older code.
- The step cache has a 5 GB budget by default, which the user can change in settings. When it is
  full, the least recently used results are deleted. A node whose results were deleted runs again
  from the nearest earlier node that still has a step cache, and the estimate includes that work.
- The engine is plain TypeScript with no React. The UI subscribes to engine events.
- The engine lives in three packages:
  - `@hexlode/format` (`packages/format`) is the pipeline file both engines read: its types, zod
    schemas, limits, migrations, the link codec and the node catalogue, which holds each node's
    ports, settings schema and defaults but no behaviour. It runs without a DOM and is published to
    npm with a JSON Schema of the file, which its `generate` script writes.
  - `@hexlode/core` (`packages/core`) holds the engine, node behaviour and the registry, cost,
    images, codecs, file items and image input. A node is its catalogue entry plus its behaviour
    (`defineNode`). Core uses no DOM-only API: the host injects what needs one through
    `EngineServices`, namely the codecs, the text renderer, the output sink and the OPFS-backed
    step cache and spill stores.
  - `@hexlode/host-browser` (`packages/host-browser`) runs core in browsers: the worker pool and
    pool host, `engine.worker`, their message protocol, pool size, the OPFS stores and the
    OffscreenCanvas text renderer. `@hexlode/host-browser/engine-worker` starts the engine worker
    and `@hexlode/host-browser/vite` gives an app's Vite config the engine build id and the
    dependency options for the codecs.
- Vite bundles the engine worker from the package's source through
  `new Worker(new URL('./engine.worker.ts', import.meta.url))`. jSquash stays out of dependency
  pre-bundling so its `new URL(wasm, import.meta.url)` keeps pointing at the WebAssembly files;
  libheif-js's CommonJS loader is pre-bundled through `@hexlode/core`, and its `.wasm` is imported
  with `?url`.

## Testing

We write tests first, using the `tdd` skill. A test must fail when the behaviour it covers is
removed.

- Node tests decode the file the node produces and check format, dimensions, sample pixel values
  and metadata.
- Fixtures are small files in the repository, generated or with a licence that allows it, covering
  every input format, transparency, EXIF orientation, location metadata and a malformed file.
- The node pair matrix connects every pair of node types and checks that the Studio's accept or
  refuse decision matches what the engine does when it runs that pair. It feeds one fixture per
  format plus one different picture, so nodes that route by content send items down every output,
  and runs as four shards that browsers run in parallel.
- Worker, OPFS, codec and ZIP tests run in real browsers through Vitest browser mode, in Chromium.
  `VITEST_BROWSERS` (such as `chromium,firefox,webkit`) picks other engines. Playwright's WebKit
  has no working OPFS, so WebKit skips the OPFS suites listed in each workspace's `vite.config.ts`.
- Integration tests (`.integration.test.ts`) run the API against a real Postgres 17 that
  `@hexlode/testing` starts with Testcontainers, with one cloned database per test process.
- Conformance cases hold the two engines together: `packages/conformance/src/__tests__/` runs them
  through the browser engine in Chromium, and `crates/hexlode-engine/tests/conformance.rs` through
  the native engine. A new native node lands with a case; a new node marks itself browser-only in
  `support.json` until then.
- Rust tests follow Cargo's layout: unit tests in a `#[cfg(test)]` module at the end of each file,
  integration tests in each crate's `tests/`.
- The web app's `test:coverage` script runs the unit and browser tests with coverage. The floors in
  `apps/web/vite.config.ts` sit a few points under current coverage; raise them as coverage grows.
- Test-only node types with data and document items, one-to-many and many-to-one behaviour prove
  what batches 2 and 3 need. They join the node pair matrix but never the product registry.
- `pnpm test:e2e` drives the production build in Chromium with Playwright; Turbo builds the web
  app first. It loads the app offline after one visit, runs an image through a quick tool, and
  opens the Studio and a saved pipeline tool.
- The batch of 500 images of 12 megapixels runs with the web app's `test:scale` script. It takes
  minutes, so the nightly workflow runs it on Sundays.
- Nothing runs on a developer's machine: every check runs in GitHub Actions
  ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
- `ci.yml` runs on pull requests and pushes to `main`: plan (which jobs the changes need; pull
  requests into `main` run them all), autofix, checks (format, lint, knip, sherif, types, commit
  messages, generated files, migrations, actionlint, shellcheck, hadolint, secret scan, Semgrep,
  dependency review), tests (unit, browser, integration), Rust (fmt, clippy, tests, `cargo deny`),
  conformance in both engines, the end-to-end tests, and both Docker images with a smoke test.
  `CI OK` is the one check branch protection requires.
- `nightly.yml` tests `main`'s head with everything, plus new advisories, a migration replay,
  full-history scans and the release build of the CLI. CodeQL and PR titles run in their own
  workflows.
- Release Please keeps one release pull request open on `main` for every component with
  releasable Conventional Commits; merging it tags and releases those components (see Deployment).

## Analytics

- PostHog starts as its TanStack Start guide shows, with `cookieless_mode: 'always'` and
  `person_profiles: 'never'`. It captures pageviews, page leaves, clicks, heatmaps and web vitals
  with element text and attributes masked; session replay is off. The app also sends its own events
  from one analytics module ([ADR 0005](./docs/adr/0005-cookieless-explicit-analytics.md)).
- PostHog is also the only error tracking and logs service
  ([ADR 0030](./docs/adr/0030-posthog-for-error-tracking-and-logs.md)). In the browser, posthog-js
  captures uncaught errors and rejections, and console warnings and errors as logs, with file names,
  paths and URL fragments removed first. The web server reports request and server function errors
  from the global middleware in `apps/web/src/start.ts` and sends its console output to PostHog
  Logs, from `apps/web/src/server.ts`, with the same key and host. The API reports 5xx errors from
  its error handler and ships its structured logs, with `POSTHOG_KEY` and `POSTHOG_HOST`. Both
  servers use `@hexlode/server-reports`: posthog-node for exceptions and a bounded OTLP/HTTP log
  sender. The web image uploads browser source maps with the PostHog CLI when
  `POSTHOG_CLI_API_KEY` and `POSTHOG_CLI_PROJECT_ID` are set, and never serves a map.
- The browser reads the public settings from a `hexlode-config` meta tag the root route writes, so
  PostHog, error tracking included, starts before hydration. posthog-js loads on its own, so a
  content blocker cannot stop the app.
- The PostHog project must have cookieless mode enabled and "Discard client IP data" turned on;
  without the first, PostHog ignores cookieless events. The client must not clear `$ip`: PostHog
  hashes it into the daily anonymous ID and drops cookieless events without it.
- The event catalogue lives in `apps/web/src/features/usage/events.ts`, and the privacy page lists it.

## Deployment

Hexlode is two Docker images. The web app (`ghcr.io/pixelactstudio/hexlode`) serves the Nitro
build and works alone. The API (`ghcr.io/pixelactstudio/hexlode-api`) runs on Bun, needs
PostgreSQL 17, applies its migrations when it starts and answers `/health`. The `Release` workflow
publishes both for x86 and ARM: `main` on every merge to `main`, and `latest` with the version tags
when that app is released. Production is the only deployment and runs both `main` images: once
both are built on a push to `main`, the workflow calls the API's Dokploy webhook, then the web
app's, on the maintainer's VPS. Production sets `HEXLODE_ENVIRONMENT=production`, and PostHog's
test account filter keeps local runs out of its dashboards. Dokploy pulls the images, sets their
environment and handles the domains and HTTPS
([ADR 0008](./docs/adr/0008-one-image-configured-at-runtime.md)).
`/api/health` answers the container health check that Dokploy's zero-downtime updates wait for.
The API reaches its Postgres service on the same VPS through `DATABASE_URL`, and the web app finds
the API through `VITE_API_URL`. `compose.yaml` runs the web app, the API and Postgres on one machine
for self-hosting, with settings from a root `.env` (`.env.example` lists them). The npm packages
and the `hexlode` binaries are published by the same workflow. [DEPLOY.md](./DEPLOY.md) has the
steps.
