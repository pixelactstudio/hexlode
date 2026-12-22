# Custom nodes are sandboxed WebAssembly

> Superseded (2026-12-22) by [ADR 0031](./0031-a-helper-website-not-a-platform.md): custom nodes were removed.

A custom node is a WebAssembly module with no imports that turns one image into another through
custom node ABI version 1. A pipeline names it as node type `custom:<sha256>` and lists the module
under `requires`. The browser engine, the native engine and the API check modules with the same
rules and report failures with the same codes.

## The ABI

The module exports `memory`, `hexlode_abi_version() -> i32` (returns 1), `hexlode_alloc(len) -> i32`,
`hexlode_free(ptr, len)`, `hexlode_manifest() -> i64` and
`hexlode_process(settings_ptr, settings_len, width, height, rgba_ptr, rgba_len) -> i64`. An i64
result packs a pointer in its high 32 bits and a length in its low 32 bits. The manifest is UTF-8
JSON `{ name, version, description, settings }`; the output of `hexlode_process` is an 8-byte header
(width and height as little-endian u32) followed by RGBA8 pixels, and a negative result is the
module's own error code.

## Decisions and reasons

- **No imports at all.** A module cannot reach the network, the file system, the clock or the page,
  so a host needs no capability system, and the browser and native hosts behave the same.
- **Fixed limits:** 4 MB per module, 512 MB of memory (declared or grown), the core engine's pixel
  limits on input and output, 16 KB of manifest and 16 KB of settings JSON, and a time limit per call.
  Memory a module declares is checked from its binary before it runs; growth past the limit fails
  the call.
- **A module must declare a memory maximum of at most 512 MB.** Without one, the guest code that
  reads the manifest could grow memory to 4 GB before any check after the call sees it, and a
  host must reserve or commit that memory first. With a maximum, the engine refuses growth itself.
  Every host (the browser, the API's inspector and the native host) refuses a module without
  one, or with a larger one, as `out_of_memory` before running any of its code. Rust's wasm32 target declares no maximum, so the SDK's build
  passes `-C link-arg=--max-memory=536870912`.
- **Settings are a small subset of JSON Schema**: one flat object of `number`, `integer`, `string`
  and `boolean` settings with `properties`, `required`, `enum`, `minimum`, `maximum` and `default`,
  plus `title` and `description`. Anything else is refused, so no engine meets a keyword it would
  ignore. `@hexlode/format` owns the schema and the settings validator, which both engines and the
  API read.
- **Signatures are read from the binary.** The JavaScript API shows export kinds but not function
  types, so `@hexlode/core/custom-nodes` reads the type, function, memory and export sections itself
  and refuses anything it cannot read, such as shared or 64-bit memories.
- **Every call gets a fresh instance**, so nothing one image leaves in memory reaches the next.
- **The browser runs each call in its own dedicated Worker** and terminates it at the time limit
  (30 seconds a call, 5 seconds to read a manifest). JavaScript cannot interrupt WebAssembly on its
  own thread, so stopping the thread is the only bound. Engine workers compile each module once per
  run and pass the compiled module to the call's worker.
- **The API verifies uploads** with the same `inspectModule`, on a worker thread it terminates at
  the time limit, and stores the manifest the module reports rather than one the uploader sends. A
  refused module answers 400 `INVALID_MODULE` with the failed check in `details.code`. A process
  checks at most two modules at once and answers 503 with `Retry-After` beyond that; each user
  uploads at most 20 modules a day and keeps at most 64 MB of modules.
- **Modules are content-addressed.** Whatever serves the bytes, a host hashes them and refuses a
  module whose SHA-256 differs from the one the pipeline lists. The web app caches modules in
  IndexedDB by hash and checks the hash on every read.

## Error codes

`module_too_large`, `invalid_module` (not WebAssembly, or does not compile), `hash_mismatch`,
`has_imports`, `missing_export`, `bad_signature`, `abi_version`, `bad_manifest`, `out_of_memory`,
`timeout`, `trap`, `bad_output` and `guest_error` (a negative result from `hexlode_process`). The
native engine adds `custom_node_missing` for a pipeline whose module was not given.

## The native host and the SDK

`crates/hexlode-wasm-host` runs custom nodes natively on wasmtime, with only its `cranelift`,
`runtime` and `std` features: no WASI and no threads. It applies the browser's numbers and checks,
in the browser's order, and reports the same codes.

- **Fuel bounds run time instead of a clock.** wasmtime counts WebAssembly operations, so a module
  stops at the same point on every machine: 30 billion for a call and 5 billion to read the ABI
  version and manifest, which stand for the browser's 30 and 5 seconds. Instantiation, and so a
  start function, runs under the same fuel.
- **A module's memory must declare a maximum of at most 512 MB**, checked when it loads after its
  initial size, as in the browser; one without is refused with `out_of_memory`. Rust modules get
  it from `-C link-arg=--max-memory=536870912`.
- **A `ResourceLimiter` grants memory growth up to 512 MB**, tables up to 100,000 elements, and
  one instance and one memory per store. A refused growth reports `out_of_memory` whatever the
  module does next. An allocation that returns 0 or memory outside the module's own is
  `out_of_memory` too, as in the browser.
- **Every call gets a fresh store and instance.** Every pointer and length a module returns is
  checked against its memory before the host reads it, and the output header must match the output
  length and the image limits.
- **The host checks settings against the manifest before every call** with the same rules as
  `validateCustomNodeSettings`, fills in defaults, and writes whole numbers without a fraction, so
  a Rust node parses an integer setting as an integer.
- **One engine per host, with a bounded cache of compiled modules** keyed by SHA-256, least
  recently used first out. `Host::load_expecting` refuses bytes whose SHA-256 differs from the one
  they were fetched under.
- **The host has two codes of its own** for failures before a module runs: `bad_settings` and
  `bad_input` (an image outside the limits, or pixels that do not match its size). `engine` means
  wasmtime could not start.
- **Where native and browser differ:** shared memories fail to compile natively, so they report
  `invalid_module` rather than `bad_signature`; modules with more than one memory do too. The
  settings object reaches the module with its keys in sorted order rather than the manifest's.
  The native host does not yet refuse a memory without a maximum, or with one above 512 MB: its
  `ResourceLimiter` already stops growth at the limit, so such a module runs natively but is
  refused by the browser and the API, which every module passes through to reach the Hub.

### Custom nodes in the native engine

`hexlode-engine` runs a `custom:<sha256>` node through the host, as the browser engine does: one
image in, turned upright first, and the module's pixels out.

- **Callers bring the modules.** `CustomNodes` loads the bytes a caller gives under a SHA-256 with
  `Host::load_expecting` and registers each module under its full node type, so the registry still
  says exactly which types a pipeline lacks. The engine never fetches a module itself.
- **A missing module refuses the run before it starts** with `custom_node_missing`, naming each
  node by the id `requires` gives it and its SHA-256. Settings the module's manifest refuses fail
  with `bad_settings`; callers check them before the run with `CustomNodes::check`.
- **Compiled modules are shared, instances never are.** One process-wide host compiles each module
  once and every worker thread calls it with a store of its own. A run that uses custom nodes
  reserves 512 MB of module memory per worker in its memory budget. Cancellation is checked before
  each call; fuel bounds the call itself.
- **Failures keep the host's code**, such as `trap`, `timeout` or `out_of_memory`, as item failures.

The CLI's `run`, `validate` and `watch` take `--custom-node FILE.wasm`, repeatable, matched to
`requires.customNodes` by the SHA-256 of the file's bytes, and `--hub URL` (or `HEXLODE_HUB_URL`),
which downloads the modules not given from `GET {URL}/v1/hub/nodes/{sha256}/module`. A Hub must be
`https`, or `http` on `localhost`, `127.0.0.1` or `[::1]`; a download is capped at the module size
limit and a minute, must hash to the expected SHA-256 (`hash_mismatch` otherwise), and is cached in
the user's cache folder (`HEXLODE_CACHE_DIR` overrides it) by SHA-256, checked again on every read.
A pipeline whose module was not given exits with code 3 and `custom_node_missing`. The MCP tools
take the modules as `customNodes` paths inside the allowed folders, and download only when the
server was started with `--hub` ([ADR 0029](./0029-mcp-lives-in-the-cli.md)). Server runs read the
modules from the Hub's table ([ADR 0024](./0024-server-runs-are-opt-in.md)).

`crates/hexlode-node-sdk` writes nodes in Rust. `hexlode_node!` writes the ABI's exports around a
`fn(&[u8], Image) -> Result<Image, i32>`. The crate is `no_std` with `alloc`; its `runtime` feature
brings `dlmalloc` as the global allocator and a panic handler that executes `unreachable` at once,
so a panic is a `trap` rather than a loop until the fuel runs out. All of its unsafe code sits in
one module, each block with a `// SAFETY:` comment.

## Costs

- A worker per call adds a few milliseconds to each image, and modules are passed to every engine
  worker of a run.
- The subset of JSON Schema is deliberately small; richer settings, such as colours or nested
  groups, need a new manifest version that every engine learns at once.
- A module that never returns holds one worker, or one API thread, until its time limit.
- Fuel counts operations, not time, so how long a call takes natively depends on the operations
  it uses and the machine. Compiling a module is not covered by fuel; the 4 MB module limit bounds
  it.
- Fuel makes compiled code a little slower, since every block counts what it runs.
- Reserving 512 MB of module memory per worker means a native run with custom nodes uses fewer
  threads within the same memory budget, whatever the module really needs.
