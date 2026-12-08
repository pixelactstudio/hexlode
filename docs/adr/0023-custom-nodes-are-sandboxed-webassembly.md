# Custom nodes are sandboxed WebAssembly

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
  refused module answers 400 `INVALID_MODULE` with the failed check in `details.code`.
- **Modules are content-addressed.** Whatever serves the bytes, a host hashes them and refuses a
  module whose SHA-256 differs from the one the pipeline lists. The web app caches modules in
  IndexedDB by hash and checks the hash on every read.

## Error codes

`module_too_large`, `invalid_module` (not WebAssembly, or does not compile), `hash_mismatch`,
`has_imports`, `missing_export`, `bad_signature`, `abi_version`, `bad_manifest`, `out_of_memory`,
`timeout`, `trap`, `bad_output` and `guest_error` (a negative result from `hexlode_process`).

## Costs

- A worker per call adds a few milliseconds to each image, and modules are passed to every engine
  worker of a run.
- The subset of JSON Schema is deliberately small; richer settings, such as colours or nested
  groups, need a new manifest version that every engine learns at once.
- A module that never returns holds one worker, or one API thread, until its time limit.
