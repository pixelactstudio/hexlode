## Steps

1. Build the pipeline in the [Studio](/studio): for example Files, Resize, Strip Metadata, Convert, Output.
2. Choose Share, then Embed on a website, and download the `.hexlode` file.
3. Put the file among your site's public files.
4. Add the element to your form:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@hexlode/sdk/dist/index.js"></script>

<form action="/upload" method="post" enctype="multipart/form-data">
  <hexlode-drop name="photos" multiple required pipeline="/web.hexlode"></hexlode-drop>
  <button>Upload</button>
</form>
```

## What to expect

Visitors drop images, their browser runs the pipeline, and your server receives only the files the pipeline wrote, under `photos`. Check the files on your server too: a visitor can send anything to a form.

The [SDK docs](/docs/sdk) cover calling it from code, styling and limits.
