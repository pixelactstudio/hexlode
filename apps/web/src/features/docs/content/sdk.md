## Add the package

```bash
npm install @hexlode/sdk
```

Or load it from a CDN, with no build step:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@hexlode/sdk/dist/index.js"></script>
```

With Vite, add these two settings to `vite.config.js`:

```js
export default {
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@hexlode/sdk"] },
};
```

## The pipeline

Build it in the [Studio](/studio), then choose Share and Embed on a website. Put the downloaded file among your site's public files, such as `web.hexlode`:

```json
{
  "format": "hexlode-pipeline",
  "version": 2,
  "name": "Web photos",
  "pipeline": {
    "nodes": [
      { "id": "files", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
      { "id": "resize", "type": "resize", "settings": { "longestEdge": 1600 }, "position": { "x": 240, "y": 0 } },
      { "id": "convert", "type": "convert", "settings": { "format": "webp" }, "position": { "x": 480, "y": 0 } },
      { "id": "output", "type": "output", "settings": {}, "position": { "x": 720, "y": 0 } }
    ],
    "connections": [
      { "id": "a", "source": "files", "sourcePort": "out", "target": "resize" },
      { "id": "b", "source": "resize", "sourcePort": "out", "target": "convert" },
      { "id": "c", "source": "convert", "sourcePort": "out", "target": "output" }
    ]
  }
}
```

## In a form

```html
<form action="/upload" method="post" enctype="multipart/form-data">
  <hexlode-drop name="photos" multiple required pipeline="/web.hexlode"></hexlode-drop>
  <button>Upload</button>
</form>
```

The form submits the processed files under `photos`, and will not submit while images are still processing.

## From your code

```js
import { runPipeline } from "@hexlode/sdk";

const files = await runPipeline(input.files, "/web.hexlode");
```

It resolves with the files the pipeline wrote, and rejects with a `HexlodeError` whose `code` says why, such as `file_type` or `pipeline_invalid`.

## Other ways to give the pipeline

Save the file as `web.hexlode.json` and import it, so a wrong path fails the build:

```js
import { runPipeline } from "@hexlode/sdk";
import web from "./web.hexlode.json";

await runPipeline(input.files, web);
document.querySelector("hexlode-drop").pipeline = web;
```

A pipeline code, copied from the Studio, needs no file. A pipeline link works too. Both go where the path goes.

## React

```tsx
import "@hexlode/sdk";
import type {} from "@hexlode/sdk/react";
import web from "./web.hexlode.json";

export function Upload() {
  return <hexlode-drop name="photos" pipeline={web} />;
}
```

A page rendered on a server must pass text, such as `pipeline="/web.hexlode"` or `pipeline={JSON.stringify(web)}`. React does not set an object when it hydrates.

## Style it

Your CSS wins over the element's own without `!important`. Parts include `zone`, `button`, `hint`, `settings`, `setting-label`, `file-name` and `error`. States are `dragging`, `processing`, `disabled`, `invalid` and `has-files`.

```css
hexlode-drop::part(button) {
  background: black;
}
hexlode-drop:state(dragging)::part(zone) {
  border-style: solid;
}
```

Add `unstyled` to start from nothing, and use the `label`, `hint` and `extra` slots for your own text. The [package readme](https://github.com/pixelactstudio/hexlode/tree/main/packages/sdk#readme) lists every part, attribute, event and custom property, with Tailwind examples.

## Limits

`runPipeline` takes up to 100 images of 100 MB each, 250 MB together. The element takes one file, or 10 with `multiple`, of 25 MB each unless you set `max-files` and `max-file-size`. A pipeline is at most 2 MB.

## Content Security Policy

The engine is WebAssembly, so `script-src` needs `'wasm-unsafe-eval'`. Bundled into your app, or with a copy of the package on your page's own origin, allow:

```text
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self';
connect-src 'self';
```

From a CDN, or any other origin, the engine starts from a `blob:` address that loads the worker from there, so `worker-src` needs both:

```text
script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval';
worker-src blob: https://cdn.jsdelivr.net;
connect-src 'self' https://cdn.jsdelivr.net;
```
