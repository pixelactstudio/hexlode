# @hexlode/sdk

Runs [Hexlode](https://github.com/pixelactstudio/hexlode) image pipelines on your visitors' devices.
Design a pipeline once in the Studio, copy its link, and use it in your site: with a function, or as
a form field that uploads the processed images instead of the originals.

## Install

```sh
npm install @hexlode/sdk
```

Or load it from a CDN, with no build step:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@hexlode/sdk/dist/index.js"></script>
```

With Vite, add two settings to `vite.config.js`. The package runs in a worker that loads each codec
when it needs it, which Vite's default worker format cannot build, and pre-bundling breaks how the
package finds that worker.

```js
export default {
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@hexlode/sdk"] },
};
```

## Run a pipeline from your code

```js
import { runPipeline } from "@hexlode/sdk";

const files = await runPipeline(input.files, "https://hexlode.damnlabs.com/tools/shared#1.…");
// File[]: what the pipeline's Output nodes wrote
```

The second argument is a pipeline link, the URL of a `.hexlode` file, or the text of one. It takes up
to 100 images of 100 MB each, 250 MB together. Options:

```js
const stop = new AbortController();
await runPipeline(files, pipeline, {
  signal: stop.signal,
  onProgress: (done, total) => console.log(`${done} of ${total}`),
});
```

It rejects with a `HexlodeError`, whose `code` says why, such as `file_type`, `pipeline_invalid` or
`cancelled`. One refused file refuses the whole call.

## Use it in a form

Importing the package also defines `<hexlode-drop>`, a drop zone for your forms.

```html
<form action="/upload" method="post" enctype="multipart/form-data">
  <hexlode-drop
    name="photos"
    multiple
    max-files="5"
    max-file-size="20MB"
    required
    pipeline="https://hexlode.damnlabs.com/tools/shared#1.…"
  ></hexlode-drop>
  <button>Upload</button>
</form>
```

The form submits the processed files under `photos`. While images are still processing, the form
is invalid and will not submit.

The pipeline can also be written inline as a `.hexlode` file:

```html
<hexlode-drop name="photos">
  <script type="application/hexlode+json">
    { "format": "hexlode-pipeline", "version": 2, "name": "Web photos", "pipeline": { … } }
  </script>
</hexlode-drop>
```

## Make a pipeline

1. Open the Studio at [hexlode.damnlabs.com](https://hexlode.damnlabs.com) and build the
   pipeline: Files, then the steps you want (for example Resize, Strip Metadata, Convert to WebP),
   then Output.
2. Share it as a link and put the link in `pipeline`, or export the `.hexlode` file and serve it
   from your site (or put its contents in the inline script).
3. To let visitors change a setting, such as the width, pin it in the Studio. `<hexlode-drop>` shows a
   field for each pinned setting, and runs their images again when one changes.

## Attributes

| Attribute       | Meaning                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------- |
| `pipeline`      | A pipeline link, or the URL of a `.hexlode` file (fetched without cookies, up to 2 MB).      |
| `name`          | The form field name for the processed files.                                                 |
| `accept`        | File types to take, as for `<input type="file">`. Defaults to the image types Hexlode reads. |
| `multiple`      | Take several files at once.                                                                  |
| `max-files`     | Files per drop with `multiple` (default 10, at most 100).                                    |
| `max-file-size` | Bytes per file, or with `KB` or `MB` (default 25 MB, at most 100 MB).                        |
| `required`      | The form needs at least one processed file.                                                  |
| `disabled`      | Takes no files and is left out of the form.                                                  |
| `label`         | The button text (default "Choose images").                                                   |

Each image may have up to 50 megapixels.

## JavaScript

```js
const drop = document.querySelector("hexlode-drop");

drop.files; // File[]: the processed files
await drop.process(fileList); // runs the pipeline, resolves with the processed files
drop.clear();

drop.addEventListener("hexlode-drop:processing", (event) => event.detail.count);
drop.addEventListener("hexlode-drop:processed", (event) => {
  event.detail.files; // File[]
  event.detail.summary; // [{ name, type, size, width, height, source: { name, type, size } }]
});
drop.addEventListener("hexlode-drop:error", (event) => {
  event.detail.code; // such as "file_too_large", "file_type", "pipeline_invalid"
  event.detail.message;
});
```

A refused or failed drop keeps the value the element had. The element also fires `input` and
`change` when its value changes.

## Styling

Set these custom properties on the element: `--hexlode-drop-background`, `-foreground`, `-muted`,
`-border`, `-accent`, `-accent-foreground`, `-active-background`, `-error`, `-focus`, `-radius`,
`-padding`, `-gap` and `-font` (each prefixed `--hexlode-drop-`). Light and dark defaults follow
`prefers-color-scheme`. Parts: `zone`, `button`, `hint`, `settings`, `setting`,
`list`, `file`, `status`, `error`.

```css
hexlode-drop {
  --hexlode-drop-accent: rebeccapurple;
}
hexlode-drop::part(zone) {
  min-height: 12rem;
}
```

## Content Security Policy

Bundled, the package needs `worker-src 'self'`. From a CDN it also needs `worker-src blob:` and the
CDN in `script-src` and `connect-src`.

## Licence

Apache-2.0. The image codecs' licences are in `dist/licenses/jsquash.txt`.
