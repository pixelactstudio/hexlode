# A native engine in Rust, held to the browser engine by conformance cases

Pipelines also run outside the browser, through a second engine written in Rust. It lives in a
Cargo workspace at the repository root with three crates of its own:

- `crates/hexlode-format` reads, checks and migrates `.hexlode` files and pipeline links, with the
  browser's limits, settings defaults and error codes.
- `crates/hexlode-engine` runs a checked pipeline over source items. It reads and writes images only
  through `crates/hexlode-codecs` ([ADR 0021](./0021-native-codecs.md)).
- `crates/hexlode-cli` is the `hexlode` command: `run`, `validate` and `nodes`.

The browser engine stays the reference. The native engine copies its semantics, not its code: the
same item types and skipping ([ADR 0003](./0003-items-skip-branches-they-cannot-enter.md)), the same
depth-first order of work per source, combining nodes that run after every source and pass inputs
on by reference ([ADR 0011](./0011-combining-nodes-pass-inputs-by-reference.md)), the same
delivered names, warnings and failure codes. A node type the native engine does not implement yet
fails each item with `not_implemented`, and the CLI refuses such a pipeline before it reads a file.

The two engines are held together by conformance cases in `packages/conformance/`. A case is a
pipeline file, inputs from shared fixtures, and the outputs every engine must produce: run status,
failures, warnings, delivered paths, and for each file its format, size, metadata facts and sampled
upright pixels with a tolerance. `support.json` lists, for every node type, which engines run it; a
case runs on an engine only when every node it uses is supported there. The native runner is
`crates/hexlode-engine/tests/conformance.rs`, and it also fails when `support.json` disagrees with
the engine's registry. The browser runner, `packages/conformance/src/__tests__/conformance.browser.test.ts`,
runs the same cases through `@hexlode/core` in headless Chromium and holds the `browser` column to
the browser registry the same way.

## Why

- **Native runs need native speed and access.** The CLI, the GitHub Action, `hexlode watch` and the
  runs API process folders of large images on machines without a browser. A Rust engine runs on
  every core with a bounded memory budget and writes straight to disk.
- **Two engines drift unless something checks them.** Hand-ported semantics are easy to get subtly
  wrong: an item that skips instead of failing, a name that resolves differently, a warning that
  goes missing. Cases that assert on decoded output catch these, and the same cases can run in the
  browser.
- **Shared data, not shared code.** The engines share the pipeline file format, the fixtures and
  the expected outputs. Compiling the browser engine to native, or the Rust engine to WebAssembly
  for the browser, would tie the Studio to a toolchain it does not need today.
- **Safe by default on local files.** The CLI never writes outside its output folder, stages files
  in a hidden folder and moves them into place on delivery, refuses to replace files unless asked,
  and does not follow symbolic links inside input folders.

## Costs

- Every node is written twice. New nodes ship in the browser first and are marked browser-only in
  `support.json` until the native one lands with conformance cases.
- The native engine has no step cache yet and keeps items waiting at combining nodes in memory,
  within the run's memory budget.
- The browser engine reports item failures without error codes, so the browser runner compares
  failing nodes and only the native runner compares failure codes.
- Rust tests follow Cargo's layout instead of the repository's `__tests__/` folders: unit tests in
  a `#[cfg(test)]` module at the end of each file, integration tests in each crate's `tests/`.
- The engine, the CLI and the Node-API binding need Rust 1.98 because the codecs' AVIF decoder
  (avif-decode 3) does, and the WebAssembly host for custom nodes (wasmtime 48) needs 1.95;
  `hexlode-format` alone builds with 1.85.
