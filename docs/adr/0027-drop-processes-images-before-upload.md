# Drop processes images before upload

`@hexlode/sdk` publishes `<hexlode-drop>`, a custom element any website adds to a form. It takes
images from a drop or the file picker, runs a Hexlode pipeline on them in a Web Worker on the
visitor's device, and becomes a form field whose value is the files the pipeline wrote. A plain
`<form>` then uploads resized, converted and stripped images instead of the originals, so the
site receives and stores only what it asked for.

- **The pipeline is a pipeline file.** The `pipeline` attribute holds a pipeline link or the URL of
  a `.hexlode` file; a `<script type="application/hexlode+json">` child can hold the file instead.
  The element checks it with `@hexlode/format`, the same contract the Studio and the native engine
  read, so a pipeline made in the Studio runs as it is. Files are fetched with
  `credentials: "omit"` and refused past 2 MB.
- **A function beside the element.** `runPipeline(files, pipeline)` runs the same worker, checks and
  limits for sites that have their own upload code. Both live in one package, `@hexlode/sdk`, renamed
  from `@hexlode/drop` before its first release, so a site installs one thing and the engine ships
  once. The `hexlode` command stays separate: it runs the native engine on local files.
- **Pinned settings show as fields.** The element shows a plain field for each setting the pipeline's
  tool pins (ADR 0026), and runs the same images again when one changes. The site's owner decides
  what visitors may change by pinning it in the Studio.
- **The browser engine runs in one worker, in memory.** The worker runs `@hexlode/core` with an
  inline host, a memory output store and no step cache. host-browser's worker pool and its OPFS
  stores are made for the Studio's long batches and leave files behind in OPFS, which a widget on
  someone else's site should not do. Drops are bounded instead: files per drop, bytes per file and
  per drop, pixels per image, and files and bytes written.
- **Form-associated custom element.** `ElementInternals` sets the processed files as the form
  value under the element's `name`, with `required`, validity and reset like a file input. A drop
  still processing makes the form invalid, so it cannot be submitted half done. Pages that upload
  with script use `element.files`, `process()` and the `hexlode-drop:*` events instead.
- **One `dist` folder that bundlers and CDNs both use.** `vp build` bundles the worker with its
  codecs into `dist/sdk.worker.js` and `dist/assets/`, with every URL relative to the file that
  names it. `vp pack` bundles the element into `dist/index.js` with its type declarations. The
  element starts the worker with `new Worker(new URL("./sdk.worker.js", import.meta.url))`, so
  Vite, webpack and Parcel bundle the worker and its codecs into the site. Loaded from a CDN, the
  worker module is on another origin, which browsers refuse to start directly; the element then
  starts a same-origin worker from a `blob:` URL that imports it.

## Consequences

- The package bundles the engine, the format and zod, and has no runtime dependencies. It is
  large to download (the codecs load only when a drop needs them), and its version names the
  engine it carries.
- Pages with a Content Security Policy must allow the worker: `worker-src 'self'` when bundled,
  `worker-src blob:` with the CDN, and the CDN in `script-src` and `connect-src`, when loaded from a
  CDN. `script-src` needs `'wasm-unsafe-eval'` either way.
- Vite users exclude `@hexlode/sdk` from dependency pre-bundling, as with jSquash itself, because
  pre-bundling breaks `new URL(..., import.meta.url)`.
- The element processes a whole drop or none of it: one refused file refuses the drop and keeps the
  value it had, so a form never submits a partial set.
- The element ships the codec licences in `dist/licenses/jsquash.txt` (ADRs 0002 and 0016).

## Considered options

- **Reuse host-browser's worker pool.** Faster for large batches, but it writes outputs and the
  step cache to OPFS, which outlives the page on a site that is not ours, and its worker reads
  OPFS directly.
- **A Vite library build.** Library mode inlines every asset as a data URL, which would put the
  codecs' WebAssembly into the JavaScript as base64.
- **Process on the server.** It costs the site upload bandwidth and
  a server, and sends the originals off the device.
