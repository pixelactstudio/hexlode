# @hexlode/sdk

Runs [Hexlode](https://github.com/pixelactstudio/hexlode) image pipelines on your visitors' devices.
Design a pipeline once in the Studio, save it as a file, and use it in your site: with a function, or as
a form field that uploads the processed images instead of the originals.

## Install

```sh
npm install @hexlode/sdk
```

Or load it from a CDN, with no build step:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@hexlode/sdk/dist/index.js"></script>
```

With Vite 6 or later, add the plugin to `vite.config.js`. It sets Vite up for the package's worker and
[checks your pipelines](#check-before-you-ship).

```js
import { hexlode } from "@hexlode/sdk/vite";

export default { plugins: [hexlode()] };
```

## Use it in a form

Importing the package also defines `<hexlode-drop>`, a drop zone for your forms. Put the
pipeline's file among your site's public files and give its path:

```html
<form action="/upload" method="post" enctype="multipart/form-data">
  <hexlode-drop
    name="photos"
    multiple
    max-files="5"
    max-file-size="20MB"
    required
    pipeline="/web.json"
  ></hexlode-drop>
  <button>Upload</button>
</form>
```

The form submits the processed files under `photos`. While images are still processing, the form
is invalid and will not submit.

## Run a pipeline from your code

```js
import { runPipeline } from "@hexlode/sdk";

const files = await runPipeline(input.files, "/web.json");
// File[]: what the pipeline's Output nodes wrote
```

It takes up to 100 images of 100 MB each, 250 MB together. Options:

```js
const stop = new AbortController();
await runPipeline(files, "/web.json", {
  signal: stop.signal,
  onProgress: (done, total) => console.log(`${done} of ${total}`),
});
```

It rejects with a `HexlodeError`, whose `code` says why, such as `file_type`, `pipeline_invalid` or
`cancelled`. One refused file refuses the whole call.

## Check before you ship

A mistyped setting, such as `widht`, is ignored when a pipeline runs, so only a check finds it. Each
of these names every problem and its place in the file:

- **The Vite plugin** covers the page with what is wrong while you develop, and stops a build.
- **The command** does the same for any other tool. Run it before a build or in CI. Without a path it
  finds every pipeline file in the project.

  ```sh
  npx hexlode-sdk check
  ```

- **`checkPipeline`** is for your tests, in Node.js or a browser:

  ```js
  import { checkPipeline } from "@hexlode/sdk";
  import web from "./web.json";

  expect(await checkPipeline(web)).toEqual({ ok: true, problems: [] });
  ```

- **Your editor** follows the `$schema` of files from the Studio, and marks a mistake as you type.
- **`<hexlode-drop>`** checks its pipeline when the page loads and writes problems to the console.

[The docs](https://hexlode.damnlabs.com/docs/sdk/check) list what it reports.

## Ways to give a pipeline

`runPipeline`, the `pipeline` property and the `pipeline` attribute take these. Each is checked the
same way, and may be up to 2 MB.

| Form               | Looks like                                        | Good for                                |
| ------------------ | ------------------------------------------------- | --------------------------------------- |
| The URL of a file  | `"/web.json"`                                  | Changing the pipeline without a rebuild |
| The file, imported | `import web from "./web.json"`            | A wrong path fails the build            |
| A pipeline code    | `"1.q1ZKy…"`                                      | No file to host                         |
| A pipeline link    | `"https://hexlode.damnlabs.com/tools/shared#1.…"` | Short pipelines shared as a link        |
| The file's text    | `'{ "format": "hexlode-pipeline", … }'`           | A server that already has the file      |

A pipeline code is what a pipeline link carries after `#`, without a link's length limit.
**Embed on a website** in the Studio gives all of them.

### Import the file

Bundlers import JSON with no plugin, and TypeScript checks
the path with `resolveJsonModule`:

```ts
import { runPipeline } from "@hexlode/sdk";
import web from "./web.json";

await runPipeline(files, web);
document.querySelector("hexlode-drop")!.pipeline = web;
```

The attribute holds text, so the property keeps an imported file as its JSON text.

### Write it inside the element

```html
<hexlode-drop name="photos">
  <script type="application/json">
    { "format": "hexlode-pipeline", "version": 2, "name": "Web photos", "pipeline": { … } }
  </script>
</hexlode-drop>
```

## Make a pipeline

1. Open the Studio at [hexlode.damnlabs.com](https://hexlode.damnlabs.com/studio) and build the
   pipeline: Files, then the steps you want (for example Resize, Strip Metadata, Convert to WebP),
   then Output.
2. Choose **Share**, then **Embed on a website**.
3. To let visitors change a setting, such as the width, pin it in the Studio. `<hexlode-drop>` shows a
   field for each pinned setting, and runs their images again when one changes.

## React

With React 19, pass the pipeline as a prop, and import the package before rendering so the element
exists. Type the element in JSX with one type-only import; it adds no code:

```tsx
import "@hexlode/sdk";
import type {} from "@hexlode/sdk/react";
import web from "./web.json";

export function Upload() {
  return <hexlode-drop name="photos" pipeline={web} />;
}
```

A page **rendered on a server** must pass text: `pipeline="/web.json"`, or
`pipeline={JSON.stringify(web)}`. React leaves an object out of the server's HTML and does not set
it when it hydrates.

## Attributes

| Attribute       | Meaning                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------- |
| `pipeline`      | The pipeline, as [above](#ways-to-give-a-pipeline). A file is fetched without cookies.       |
| `name`          | The form field name for the processed files.                                                 |
| `accept`        | File types to take, as for `<input type="file">`. Defaults to the image types Hexlode reads. |
| `multiple`      | Take several files at once.                                                                  |
| `max-files`     | Files per drop with `multiple` (default 10, at most 100).                                    |
| `max-file-size` | Bytes per file, or with `KB` or `MB` (default 25 MB, at most 100 MB).                        |
| `required`      | The form needs at least one processed file.                                                  |
| `disabled`      | Takes no files and is left out of the form.                                                  |
| `label`         | The button text (default "Choose images").                                                   |
| `unstyled`      | Drops the default look. See [Styling](#styling).                                             |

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
  event.detail.summary; // [{ name, type, size, width, height, source: { name, type, size, file } }]
});
drop.addEventListener("hexlode-drop:error", (event) => {
  event.detail.code; // such as "file_too_large", "file_type", "pipeline_invalid"
  event.detail.message;
});
```

A refused or failed drop keeps the value the element had. The element also fires `input` and
`change` when its value changes.

## Styling

Your CSS wins over the element's own, whatever its specificity: rules on `hexlode-drop`, on its
parts and utility classes need no `!important`.

### Custom properties

`--hexlode-drop-background`, `-foreground`, `-muted`, `-border`, `-accent`, `-accent-foreground`,
`-active-background`, `-error`, `-focus`, `-radius`, `-padding`, `-gap` and `-font` (each prefixed
`--hexlode-drop-`). Light and dark defaults follow `prefers-color-scheme`.

```css
hexlode-drop {
  --hexlode-drop-accent: rebeccapurple;
}
```

### Parts

| Part               | What it is                            |
| ------------------ | ------------------------------------- |
| `zone`             | The whole drop area                   |
| `button`           | The button that opens the file picker |
| `hint`             | The line under the button             |
| `settings`         | The pinned settings                   |
| `setting`          | One setting: its label and control    |
| `setting-label`    | A setting's text                      |
| `setting-input`    | A number, text or colour field        |
| `setting-select`   | A list of choices                     |
| `setting-checkbox` | A checkbox                            |
| `progress`         | The bar while images are processed    |
| `list`             | The processed files                   |
| `file`             | One file                              |
| `thumbnail`        | Its picture                           |
| `file-name`        | Its name                              |
| `file-detail`      | Its pixels, and the size it had       |
| `file-size`        | Its size                              |
| `file-saved`       | How much smaller it is                |
| `status`           | Progress                              |
| `error`            | Why a drop was refused                |
| `input`            | The hidden file input                 |

```css
hexlode-drop::part(zone) {
  min-height: 12rem;
}
```

### States

`dragging`, `processing`, `disabled`, `invalid` (an error is showing) and `has-files`. Each is a
custom state on the element and also a part name on `zone`, `button`, `hint`, `settings`, `list`,
`status` and `error`:

```css
hexlode-drop:state(processing)::part(zone) {
  border-style: solid;
}
/* The same, in browsers without :state(), such as Safari before 17.4. */
hexlode-drop::part(zone processing) {
  border-style: solid;
}
```

Write them as two rules: a browser drops a whole selector list it cannot read. For form validity, use
`:invalid` and `:user-invalid`, which follow `required` and processing.

### Slots

| Slot    | Replaces                                  |
| ------- | ----------------------------------------- |
| `label` | The button text                           |
| `hint`  | The line under the button                 |
| `extra` | Nothing: your own content, under the hint |

```html
<hexlode-drop pipeline="/web.json">
  <span slot="label">Choisir des images</span>
  <span slot="hint">ou déposez-les ici</span>
  <small slot="extra">JPEG ou PNG</small>
</hexlode-drop>
```

Give an icon in the button a text alternative. Progress and error messages are in English.

### Without the default look

`unstyled` removes every default style and keeps what the element needs to work.

```css
hexlode-drop[unstyled]::part(zone) {
  display: grid;
  gap: 1rem;
  border: 1px solid;
}
```

### Tailwind

Utilities style the element itself, and arbitrary variants reach its parts and states. In a part
list, write `_` for the space.

```html
<hexlode-drop pipeline="/web.json" class="mx-auto max-w-md [&::part(button)]:bg-black"></hexlode-drop>

<hexlode-drop
  unstyled
  pipeline="/web.json"
  class="rounded-lg border border-dashed p-6 [&::part(button)]:rounded-full [&::part(button)]:bg-black [&::part(button)]:px-4 [&::part(button)]:py-2 [&::part(button)]:text-white [&::part(zone_processing)]:opacity-60 [&:state(dragging)]:bg-sky-50"
></hexlode-drop>
```

## Content Security Policy

The engine is WebAssembly, so `script-src` needs `'wasm-unsafe-eval'`. Bundled into your app, or
with a copy of `dist` on your page's own origin, allow:

```text
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self';
connect-src 'self';
```

From a CDN, or any other origin, the engine starts from a `blob:` address that loads the worker from
there, so `worker-src` needs both:

```text
script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval';
worker-src blob: https://cdn.jsdelivr.net;
connect-src 'self' https://cdn.jsdelivr.net;
```

## Licence

Apache-2.0. The image codecs' licences are in `dist/licenses/jsquash.txt`.
