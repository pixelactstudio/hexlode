# @hexlode/drop

`<hexlode-drop>` is a drop zone for your forms. It runs a [Hexlode](https://github.com/pixelactstudio/hexlode)
pipeline on the visitor's device before anything is uploaded, so your form sends resized, converted
images instead of the originals.

## Install

```sh
npm install @hexlode/drop
```

```js
import "@hexlode/drop";
```

Or from a CDN, with no build step:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@hexlode/drop/dist/index.js"></script>
```

Vite users: add `optimizeDeps: { exclude: ["@hexlode/drop"] }`, because pre-bundling breaks how the
package finds its worker and codecs.

## Use it in a form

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

Custom nodes are not supported yet.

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
`prefers-color-scheme`. Parts: `zone`, `button`, `hint`, `list`, `file`, `status`, `error`.

```css
hexlode-drop {
  --hexlode-drop-accent: rebeccapurple;
}
hexlode-drop::part(zone) {
  min-height: 12rem;
}
```

## Content Security Policy

Bundled, the element needs `worker-src 'self'`. From a CDN it also needs `worker-src blob:` and the
CDN in `script-src` and `connect-src`.

## Licence

Apache-2.0. The image codecs' licences are in `dist/licenses/jsquash.txt`.
