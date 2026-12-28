# Hexlode product

> Updated: 2026-12-22 (version 5: a helper website; the Hub, accounts, custom nodes, Say it and
> server runs are removed)
> Delivery plan: [implementation.md](./implementation.md). Vocabulary: [CONTEXT.md](./CONTEXT.md).
> Decisions and their reasons: [docs/adr/](./docs/adr/).

## Summary

Hexlode is an open-source image-processing app that runs in the browser. It has two levels:

- Quick tools do one common job on a simple page: drop images, pick settings, download.
- The Studio is a node editor for batch work. Users drag nodes onto a canvas, connect them into
  branching pipelines, run hundreds of images through them, and save the pipeline for reuse.

Images are processed on the user's device. Hexlode is a helper website, not a platform: there are no
accounts, nothing is published to it, and it has no database
([ADR 0031](./docs/adr/0031-a-helper-website-not-a-platform.md)). A pipeline designed in the Studio
also works elsewhere: the same pipeline file becomes a tool page for people, an uploader for
websites, a command for developers and CI, and an automation for a user's own folders.

The project is open source first: someone who finds the repository should be able to clone it and
run it, or self-host the web app with one Docker image.

## Users

Anyone who converts, compresses or resizes images, and people who repeat the same image work on
large batches: photographers, web developers, designers, shop owners and content creators.

## Home page

Hexlode has two things: the tools and the Studio. The home page shows both: a heading says what
Hexlode is (image tools that run in the browser), then every tool sits in one of three short groups,
Convert, Size and shape, and Mark and clean. Each tool is a card with its icon, its name and a line
of a few words, and the whole card opens it. A last row leads to the Studio, for jobs that need more
than one step. The page is plain and centred and fills one laptop screen together with the
footer, without scrolling; on a narrower screen the groups stack.

Images follow the user while the tab is open: from one tool to the next and into the Studio, until
they are removed. Nothing is stored; a reload starts empty.

Quick tools and built-in tools share the list, because to the person using them both are tools.
Pipelines saved in this browser follow as Your tools. The groups live in
`apps/web/src/features/tools/constants.ts`. Each group has a colour, the one the Studio gives nodes
that do the same job, and a tool's page shows its icon in that colour.

The home page describes what Hexlode can do without absolute promises: it says the work can run on
the device without uploading, never that nothing is ever uploaded. It has no screenshots, scenes or
marketing sections.

Every page shares one frame that stays mounted while pages change. The top bar holds the name,
which links to the home page, a Tools menu with every tool in the home page's groups, the Studio, the
docs, the SDK, the guides, a GitHub link and the colour mode. On a phone the links are in a drawer. It is opaque
and has the same width on every page, so it never moves, and every page lines up with it. Only the
Studio and its top bar span the window. The footer's columns
lead to the tools in the home page's groups, the ways to build with Hexlode, the docs, guides and
open-source project, and the other Damn Labs products. Under them it says who makes Hexlode, Damn
Labs, a Pixelact Studio product, with an email address, the privacy page and the licences. The Studio has no footer.

The colour mode is dark, light or the system's. Dark is the default and is pitch dark. The choice
is kept in browser storage and applied before the page paints, so a light page never flashes dark.

## Quick tools

| Tool           | Job                                                                          |
| -------------- | ---------------------------------------------------------------------------- |
| Convert        | Change format: JPEG, PNG, WebP, AVIF, JPEG XL or QOI, from those or HEIC.    |
| Compress       | Reduce file size by quality setting or by target size.                       |
| Resize         | Change dimensions by width, height, percent or longest edge.                 |
| Crop           | Cut to an aspect ratio such as 1:1, 4:5 or 16:9, from the centre or an edge. |
| Rotate         | Turn photos upright, rotate by quarter turns or flip them.                   |
| Strip metadata | Remove all metadata, only location data, or everything except copyright.     |

Every quick tool opens JPEG, PNG, WebP, AVIF, JPEG XL, QOI and HEIC images. HEIC, the iPhone
default, is opened but never written: a HEIC photo whose pixels change comes out as JPEG, or PNG
when it has transparency, and the results say so. Strip metadata keeps HEIC photos HEIC.

Under every tool, one line says that it is free, needs no account and works without uploading, beside
a link to the guide that shows the tool at work, when there is one.

Each quick tool is a fixed pipeline that runs on the same engine as the Studio. A quick tool page
is a small workspace: the tool's icon, name and one line above a large stage with the settings beside
it, stacked on phones. The stage starts as a drop area. With images it shows one of them as the tool
changes it, following the settings live before anything runs, and a line under it gives the format,
dimensions and file size before and after. Images can be dropped anywhere on the page or pasted.

What the stage shows follows from the pipeline and the shapes of the images. An image that keeps its
shape is split against its original, and one that changes shape switches between before and after.
Crop shows the whole original with the part it cuts away dimmed. Strip metadata lists what the file
holds and which of it goes. JPG to PDF shows the page. The preview works on the file at full size, so
the size shown is the size a run saves; where that would take longer than about two seconds it works
on a smaller copy, and says the size is about right. After a run the stage shows the saved file.

A filmstrip under the stage holds every image, however many: a click shows one, and each can be
removed. After a run each shows its change in size, or that it failed or was skipped, and a button
that downloads it alone. Refused files are listed with the reason. The run button, progress and the
download button stay in view under the settings. After a run they say in large text how much smaller
the images got, with a bar for the size that is left. The page is prerendered with the tool in
place, so it never waits for scripts before showing the drop area and settings.

Settings keep their place when options change, and the panels keep their height: a setting that
does not apply is shown disabled with the reason, not hidden, and text or fields that change with
an option keep the room of the longest version. A single result downloads as the file itself; several download as a ZIP.
Compress by quality never returns a file larger than the original.

A pipeline tool is a saved Studio pipeline opened as a quick tool page. The user builds the
pipeline once, then drops new images into the simple page whenever they need it.

## Built-in tools

A built-in tool is a pipeline tool that ships with Hexlode, on its own page at `/tools/<slug>`.
It looks like a quick tool page, with the settings of one or two of its nodes for a tool that needs
them, such as the watermark text.
Each page is prerendered, has its own title, description and share card, and offers Open in
the Studio to change the pipeline.

The list stays short on purpose. A job earns a page only when people search for it by name in large
numbers, repeat it, and Hexlode does all of it on the device better than a single quick tool. No
page exists only to catch a search. The list and the reason for each entry live in
`apps/web/src/features/built-in-tools/`.

| Tool               | Job                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| HEIC to JPG        | Turns iPhone HEIC photos into JPEG, upright, keeping their date, camera and location.          |
| WebP to JPG        | Turns WebP images saved from the web into JPEG, with transparency made white.                  |
| JPG to PDF         | Puts every image on its own page of one PDF, upright, on A4, Letter or the image size.         |
| Watermark photos   | Writes a text watermark on every photo, in a corner or tiled, keeping each format.             |
| Add logo to photos | Places a logo on every photo at the same corner, size and opacity. Runs once a logo is chosen. |

The home page lists the built-in tools beside the quick tools, in the same groups.

## Studio

The Studio is for desktop screens. Phones and narrow windows get a message that points them to the
quick tools.

### Layout

- A node library lists every node type by category, one line each. Its title, search box and filter
  stay while the list scrolls, and each category's name stays at the top while its nodes scroll.
  The user searches by name or description, narrows the list to one category with the filter button
  beside the search box, and rests the pointer on a node to read what it does and what it takes. A
  click adds the node, and Enter in the search box adds the first match; dragging places it on the
  canvas. With nothing selected and one connection into an Output node, a click puts the node into
  that connection, with room made for it in one undo step, so a chain grows click by click; the
  node it just added may stay selected. Ctrl K opens the quick add search box. The library folds
  into a rail of node icons to give the canvas more room.
- The header is about the pipeline: its menu (new, open, save, import, download), its name
  as plain text that a click makes editable, a dot while changes are unsaved, Templates, undo and
  redo, help, settings, Save, and Share with every way to pass the pipeline on. Save offers "Save in
  this browser" and "Download pipeline file", and Share offers the download too. A new pipeline asks
  first when there are unsaved changes.
- The run dock floats over the bottom of the canvas and is about the run: add images, how many there
  are and the estimate, Run, progress and Cancel, then Download.
- The canvas holds the pipeline. Any output can connect to several nodes, so a pipeline branches
  like a tree. Nodes and connections can be selected and deleted with the Delete key. Ctrl A
  selects every node, and the arrow keys move the selection one grid step, or five with Shift.
- Quick add: letting go of a connection on empty canvas opens a small search box at the pointer.
  It lists the nodes that output can feed first, then those that narrow the stream with the
  reason, then the refused ones greyed with the reason. Choosing one adds it there, connected.
  Tab over the canvas opens the same box at the pointer, after the selected node when exactly one
  is selected. Ctrl K and Add node after use it too.
- Dropping a node that has no connections, or a node from the library, onto a connection puts it
  in between when both halves are allowed; the connection highlights while the node is over it.
  The nodes after it move right to make room, in one undo step.
- Tidy layout (L, or the canvas controls and menu) lays the pipeline out in columns, left to right,
  with as few crossing connections as it can, in one undo step.
- The view keeps the whole pipeline framed as nodes gain their images and panels open, until the user
  pans, zooms or drags a node. F frames the selected nodes, or the whole pipeline when none is
  selected. A large pipeline can zoom out to fit.
- A minimap in the corner shows the whole pipeline in category colours. It starts shown for pipelines
  of more than 12 nodes; M shows or hides it.
- Right-clicking a node, a connection or the empty canvas opens a menu: add a node after this one,
  add an Output, duplicate, disconnect, delete, undo, redo, tidy layout, fit to screen and the
  minimap. Shift and right-click opens the browser's own menu.
- An inspector panel slides in when a node is selected. The node's name and description stay at the
  top while the rest scrolls: the node's settings, its tool page pins (folded), why the sample
  skipped or failed it, and the last run as tiles (done, skipped, failed) with the size before and
  after. Options most people never change sit under More options.
- A Viewer is docked below the canvas. It shows the selected node's output on the sample image at
  full preview size (1024 pixels), not the thumbnail, with its format, dimensions and size change
  against the input, such as "−62% · 184 KB". The user zooms with the wheel or buttons, drags to
  pan, and switches between Fit and 1:1; above 100% pixels show square. Compare sets the output
  against the sample as it entered the pipeline, or against the node it receives from, with a
  split handle dragged across the image. Diff marks the pixels that changed, faint for the small
  differences lossy encoding makes and solid for real changes, and says what share changed. Data
  nodes show their text, and document nodes what they make. The Viewer folds into a bar, its
  height is dragged, and both are remembered. Keys: V opens or closes it, C compares, 0 fits and 1
  shows 100%. It appears with the first image. After a run it makes room for the results, and comes back when the
  pipeline changes. With
  nothing selected it shows what reaches the Output node.
- How the Studio works and its shortcuts are behind a help button, not always on screen.
- A new Studio opens on a canvas with Files connected to Output. Templates in the header, or New
  pipeline in the menu, opens the template picker: Web-ready photos, Photos for email, Remove
  location, Square thumbnails, WebP and AVIF, Responsive image set, Watermark and compress,
  Instagram carousel, and Blank (Files and Output). Each template is a card with a drawing of its
  nodes on a piece of canvas. Above them the picker starts a blank canvas, imports a pipeline file
  and opens saved pipelines.
- Each tab keeps its open pipeline as a draft, so a reload does not lose it, while a new tab or
  visit to `/studio` starts fresh. A new pipeline nobody has changed is not kept. A saved pipeline
  opens at `/studio?pipeline=<id>`. For a day, a new Studio opens the picker to offer the last
  pipeline with unsaved changes from another tab, in case a tab was closed by mistake. Images are
  not kept; the user adds them again.
- Run stays disabled until the pipeline has images and an Output node, and the canvas offers to add
  the Output node.

### What the canvas shows

The canvas shows real engine data so the user can see the work happening:

- The image is the largest thing on a node: a live preview of its output, edge to edge and whole, with
  its format, dimensions and size in the corners, for a sample image the user picks; the
  first image added is the sample until the user picks another. Previews run on a copy scaled to
  1024 pixels. The preview updates when a setting changes. The full batch runs only when the user
  presses Run.
- A slim strip of the added images runs along the bottom of the canvas. Clicking one, or the left
  and right arrow keys while nothing is being edited, makes it the sample; the sample is
  highlighted. Only the images in view are drawn, so thousands of images stay light.
- During a run, each node shows a small progress ring and counts (processed, skipped, failed)
  that tick up, with bytes in and out and time. After the run, each node shows its share of the
  run time as a thin bar, so the slow step stands out.
- A connection is a curve that runs from the colour of the node it leaves to the colour of the node it
  enters. Only the connections items are passing through animate: dots travel along them, faster and
  denser as more items pass per second. Connections carry small labels: item count, formats such
  as "PNG only", size saved and, while items pass, the rate. Between nodes placed close together
  the label keeps to the count. With reduced motion the dots stay away and counts change at once.
- After a run, a results drawer opens under the canvas with each Output node's results: thumbnails
  with the name, format, dimensions and size, or a table, under a heading per source when one image
  made several files. A result opens large, with its size change, steps to the next and previous
  one, and compares with its source, split when the shapes match. Each result downloads on its own,
  and Download all takes the Output's ZIP. Results sort by bytes saved and narrow to the images
  that failed or skipped, each with its reason. Long runs show a page at a time.
  The drawer takes the sample strip's place while it is open, and folds away to give the canvas its
  room.
- The React Flow attribution is hidden.

### Compatibility rules

Each node declares which items it accepts and which it produces. The Studio uses these
declarations to keep pipelines valid:

- A connection is refused when the upstream node can never produce anything the downstream node
  accepts. The message says why and suggests a fix, for example "Optimize PNG needs PNG images.
  Add Convert to PNG before it."
- A connection that narrows the stream is allowed. The connection gets a label such as "PNG only"
  and a toast explains that other formats skip this branch.
- The Files node accepts every format that at least one branch can handle. It refuses files that
  no branch can use and says which formats the pipeline accepts.
- During a run, an item that a node cannot accept skips that branch and continues through the
  other branches. Skips are counted and shown separately from failures.

### Runs

- A run processes items on the device in Web Workers. The interface stays responsive.
- Before a run the Studio shows an estimate, for example "about 2,000 encodes, roughly 12 minutes
  on this device".
- There is no limit on the number of files. Single images that are too large to decode safely are
  refused with a clear reason.
- Each node keeps a step cache of its last results. When the user changes a setting and runs
  again, only that node and the nodes after it run.
- The user can cancel a run. Items already finished stay available.

### Output nodes

An Output node saves every item that reaches it into browser file storage and passes the same item
on to the next nodes at the same moment. Output never slows the pipeline. When the last item
arrives, Output builds a ZIP from storage and shows a Download button. An Auto-download switch on
the node downloads the ZIP as soon as it is ready; it is off by default. A pipeline can have
several Output nodes, and each delivers on its own. Output can also save straight into a folder in
browsers that allow it. Saving into a folder never replaces a file: an output whose name is taken
gets a number before its extension, `photo-1.jpg`, and the results say how many did.

## Node catalogue

Items are images, data (JSON or text) or documents (PDF). Images are JPEG, PNG, WebP, AVIF,
JPEG XL, QOI or HEIC, and every node that takes images takes all of them. HEIC (with HEIF) is
decoded but never encoded: where a node keeps an image's format, such as Convert set to keep each
format or Output with an image whose pixels changed, HEIC becomes JPEG, or PNG when it has
transparency, and the run warns. Batch numbers match the phases in
[implementation.md](./implementation.md).

### Input and routing

| Node        | What it does                                                                                                                                                                                        | Batch |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Files       | Takes dropped files or a folder, including HEIC photos. Starts every pipeline.                                                                                                                      | 1     |
| Filter      | Routes items by rules on format, file size, dimensions, orientation or transparency. Each rule has its own output, plus an output for everything else. An item leaves by the first rule it matches. | 1     |
| Inspect     | Shows format, dimensions, size and metadata per item. Passes items through unchanged.                                                                                                               | 1     |
| Deduplicate | Drops exact duplicates (the same pixels), or near duplicates by image fingerprint (brightness pattern, colours and shape). Waits for every image; duplicates leave by their own output.             | 2     |

### Size and shape

| Node              | What it does                                                                                                                     | Batch |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Resize            | Resizes by width, height, percent or longest edge, with fit, fill or exact modes and a choice of resampling method.              | 1     |
| Crop              | Crops to an aspect preset (1:1, 4:5, 16:9 and others), from the centre or a chosen position. Turns the image upright first.      | 1     |
| Rotate / Flip     | Rotates and flips, including automatic rotation from the camera orientation tag.                                                 | 1     |
| Auto-trim         | Removes plain-colour or transparent borders.                                                                                     | 2     |
| Pad / Extend      | Adds space to reach an aspect ratio, with an optional margin on every side, filled with a colour or a blurred copy of the image. | 2     |
| Pixel-art upscale | Enlarges pixel art 2x to 4x with sharp edges.                                                                                    | 2     |
| Split / Tile      | Cuts one image into a grid of images.                                                                                            | 2     |

### Colour and look

| Node           | What it does                                           | Batch |
| -------------- | ------------------------------------------------------ | ----- |
| Adjust         | Changes brightness, contrast, saturation and exposure. | 2     |
| Filters        | Applies grayscale, sepia, duotone or invert.           | 2     |
| Sharpen / Blur | Sharpens, or blurs the whole image or a region.        | 2     |
| Background     | Replaces transparency with a colour.                   | 2     |

### Overlays

| Node                     | What it does                                                            | Batch |
| ------------------------ | ----------------------------------------------------------------------- | ----- |
| Text watermark           | Places text with position, size, opacity and an optional repeated tile. | 2     |
| Image watermark          | Places a logo (PNG, WebP or SVG) with position, scale and opacity.      | 2     |
| Border / Rounded corners | Adds a frame or rounds the corners.                                     | 2     |

### Metadata

| Node                   | What it does                                                                                                                                                                                                                                                                       | Batch |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Strip metadata         | Removes all metadata, only location data, or everything except copyright, without re-encoding. Keeps the colour profile unless told otherwise, and keeps a camera orientation tag so photos stay upright. A HEIC photo keeps its colour profile, which belongs to the coded image. | 1     |
| Set copyright / author | Writes author and copyright fields without re-encoding. Empty fields stay as they are.                                                                                                                                                                                             | 3     |

### Output and encoding

| Node                | What it does                                                                                                                                                                                                                                          | Batch |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Convert             | Encodes to WebP, AVIF, JPEG, JPEG XL, PNG or QOI with the encoder's real settings, or keeps each item's format (HEIC becomes JPEG, or PNG with transparency). Re-encoded images are stored upright; JPEG has no transparency, so it fills with white. | 1     |
| Compress to size    | Finds the highest quality that fits a target size such as 200 KB. Kept at each format, it makes HEIC into JPEG.                                                                                                                                       | 1     |
| Optimize PNG        | Makes PNG files smaller without changing pixels.                                                                                                                                                                                                      | 1     |
| Rename              | Names files from a template such as `{name}-{width}w`. The extension follows the format. Output numbers duplicate names.                                                                                                                              | 1     |
| Output              | Saves items, passes them on, and delivers a ZIP or folder.                                                                                                                                                                                            | 1     |
| Compare             | Shows a before and after slider and the size difference. Passes items through.                                                                                                                                                                        | 1     |
| Best format         | Encodes several formats and keeps the smallest. An image with transparency is not made into JPEG, unless JPEG is the only candidate, which warns.                                                                                                     | 3     |
| Responsive set      | Makes several widths and a ready `srcset` HTML snippet. Widths larger than an image become its own width.                                                                                                                                             | 3     |
| Favicon / App icons | Makes every favicon and app icon size from one image, an ICO file, a web app manifest and the HTML tags.                                                                                                                                              | 3     |
| Placeholder         | Generates a tiny blurred preview code for websites: a data URI or a BlurHash, with the size and average colour, as JSON.                                                                                                                              | 3     |
| Palette             | Extracts the main colours as JSON or CSS variables.                                                                                                                                                                                                   | 3     |
| Contact sheet       | Combines many images into one grid image, with file names if wanted. Starts a new sheet when one is full.                                                                                                                                             | 3     |
| Images to PDF       | Combines images into one PDF, one page each. JPEG files go in as they are.                                                                                                                                                                            | 3     |

## Saving and sharing pipelines

- Clicking Save stores the pipeline in the browser. The save dialog always shows one line: "Saved in
  this browser only. Clearing site data deletes it; download a pipeline file to keep a copy."
- Nothing is stored in the browser until the user clicks Save or starts a run.
- A pipeline exports to and imports from a pipeline file, `<name>.json`. It is versioned JSON, and older
  versions are migrated on import.
- Share copies a pipeline link: the pipeline file, compressed, after the `#` of a link to Hexlode.
  The part after `#` never reaches the server, so the pipeline is not stored anywhere but the link.
  Opening the link shows the pipeline as a pipeline tool page, with Save and Open in the Studio.
  A pipeline too large for a link says why (usually a watermark logo) and offers to download its
  pipeline file instead. A damaged or unreadable link says so and opens nothing.
- Each saved pipeline counts its runs in the browser, and the run event carries that count, so
  Hexlode can see whether people come back to their pipelines.

## Offline and installing

- After one online visit, Hexlode works without a connection: the home page, the quick tools,
  the built-in tools, pipeline tools and the Studio open and run, with every codec, including formats not used yet.
  Pages load from the network when there is one, so a new version shows on the next online visit;
  without one they open from the copy kept in the browser. A small Offline badge shows in the top
  bar while there is no connection.
- The copy holds Hexlode's own files, never images. Clearing the site's data removes it, as the
  privacy page says.
- Hexlode can be installed from the browser as an app.
- The installed app does not register file handlers or a share target; files are added on the
  page, as in the browser.

## Pipelines elsewhere

Every surface below reads the same pipeline file, so a pipeline made in the Studio works everywhere
without changes.

### Tool pages

A pipeline becomes a tool by pinning the settings other people may change. Each setting in the
Studio's inspector has a pin, with an optional label, and the Tool page dialog sets the tool's title
and description. Share as a tool copies a pipeline link; opening it shows tool mode: the title and
description, the drop area, only the pinned settings, Run, and Open in the Studio. What a visitor
changes on a tool page is never saved.

### The SDK

`@hexlode/sdk` runs a pipeline inside other websites, on the visitor's device. `runPipeline(files,
pipeline)` does it from a site's own code. A site gives the pipeline as the path of its
file, as that file imported by its code, as a pipeline code or as a pipeline link.

`<hexlode-drop>` is a form field any website can add. It runs a pipeline on the visitor's device and
uploads the processed images instead of the originals, so a site receives only what it asked for. It
shows a field for each setting the pipeline pins, so visitors can change what the site allows.
The SDK also checks pipelines before they ship: `checkPipeline` in a site's tests, the
`hexlode-sdk check` command before a build or in CI, and a Vite plugin that shows a broken pipeline on
the page during development and stops a build. A mistyped setting is an error there.

A page's CSS can restyle every part of it, by its states too, or drop the default look. The
Studio's embed dialog offers the file, the import and the code, so no pipeline is too large for a
link to embed. The SDK is published to npm and loads from a CDN with no build step.

### One engine everywhere

The `hexlode` command runs pipeline files and links on local folders, with native speed and no
browser: `hexlode run`, `validate`, `inspect` and `nodes`. It never writes outside its output folder
and never replaces a file unless asked. `hexlode watch` runs a pipeline on new files in a folder,
`hexlode mcp` lets AI agents run the same pipelines on folders they are allowed, and a GitHub Action
runs a pipeline over a repository's images in CI.

## Docs

The docs are at `/docs`, with a sidebar, a search that runs in the browser, and a list of the page's
headings. They cover how Hexlode works, the website, every node with its settings and a picture of
what it does, the SDK, the command line with its MCP server and GitHub Action, and a reference: the
formats, the pipeline file, the limits and self-hosting. They show rather than tell: diagrams explain
what happens where, pipelines are drawn as their nodes and open in the Studio with one click, and the
SDK pages run the real drop zone and show the photo before and after.

The guides are at `/guides`, apart from the docs and written like a blog. Each one solves one real
job, such as removing the location from photos, on real photos and with measured results.

Both say proudly what Hexlode does well, and every claim is true: figures are measured, node settings
come from the node catalogue, and tests check commands, options, error codes, action inputs, pipeline
files, settings, pictures and links against the code.

## Analytics

Analytics are always on and store nothing in the browser, so the app needs no cookie banner.
Hexlode records detailed product events: runs, image counts, successes, skips, failures with reasons,
timings, the quick tools used, and the shape and settings of pipelines. Analytics never include
file names, paths, pixels, image metadata or text the user types. The app has a short privacy page
that lists what it collects.

## Out of scope for now

- Accounts, publishing pipelines, custom nodes and processing on a server (ADR 0031).
- Billing, credits and paid plans. Local processing stays free and unlimited.
- HEIC output, animated images and colour-profile conversion.
- Dither and retro effects.
- The Studio on phones.
