# Hexlode product

> Updated: 2026-12-09 (version 4: the platform: the Hub, accounts, custom nodes, Say it, tool pages,
> Drop, Autopilot and the `hexlode` command)
> Delivery plan: [implementation.md](./implementation.md). Vocabulary: [CONTEXT.md](./CONTEXT.md).
> Decisions and their reasons: [docs/adr/](./docs/adr/).

## Summary

Hexlode is an open-source image-processing app that runs in the browser. It has two levels:

- Quick tools do one common job on a simple page: drop images, pick settings, download.
- The Studio is a node editor for batch work. Users drag nodes onto a canvas, connect them into
  branching pipelines, run hundreds of images through them, and save the pipeline for reuse.

Images are processed on the user's device. Version 4 makes Hexlode the image layer other things are
built on: a pipeline is designed once in the Studio, and the same `.hexlode` file becomes a tool for
people, an uploader for websites, a command for developers and CI, an action for AI agents, and an
automation for a user's own folders. An optional API adds accounts and the Hub; without it,
everything else still works on the device.

The project is open source first: someone who finds the repository should be able to clone it and
run it, or self-host the web app, the API and the database with one `compose.yaml`.

## Users

Anyone who converts, compresses or resizes images, and people who repeat the same image work on
large batches: photographers, web developers, designers, shop owners and content creators.

## Home page

Hexlode has two things: the tools and the Studio. The home page is the list of tools, plain and
centred, and fits one laptop screen without scrolling. A heading says what Hexlode is (image tools
that run in the browser), one line says the Studio chains the steps when one tool is not enough,
and one button opens the Studio. Below it every tool sits in one of four short groups, each with an
icon, its name and a line of a few words: Convert, Size and shape, Mark and clean, and For the web.
Quick tools and built-in tools share the list, because to the person using them both are tools.
Pipelines saved in this browser follow as Your tools. The groups live in
`apps/web/src/features/tools/constants.ts`.

The home page describes what Hexlode can do, not promises that a later cloud mode would break:
it says the work can run on the device without uploading, never that nothing is ever uploaded or
that there are no accounts. It has no screenshots, scenes or marketing sections.

Every page shares one frame that stays mounted while pages change. The top bar holds the name,
Tools (the home page), the Studio, the Hub when there is an API, an Account link when there is an
API, a GitHub link and the colour mode. It is opaque, lines up with
the 1080-pixel column, and spans the window on the Studio. The footer is one line: the licence, a
credit to Damn Labs, and links to the privacy page, the codec licences and the repository. The
Studio has no footer.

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

Each quick tool is a fixed pipeline that runs on the same engine as the Studio. A quick tool page
shows the tool's name and one line, then two panels, Images and Settings, side by side on wide
screens and stacked on phones. The first holds the drop area
and the list of added images, with a thumbnail, a full-size preview and a remove button for each.
Files the browser cannot show itself, such as HEIC, JPEG XL and QOI, get a preview drawn on the
device. The second holds the settings for that job and, under them, the run button, progress and
the download button. The two panels are always the same height, and the drop area grows to fill its
panel. A results list with before and after sizes follows the panels. Crop shows the chosen shape
and position on a landscape and a portrait photo. The page renders on the server with the tool in
place, so it never waits for scripts before showing the drop area and settings.

Settings keep their place when options change, and the panels keep their height: a setting that
does not apply is shown disabled with the reason, not hidden, and text or fields that change with
an option keep the room of the longest version. A single result downloads as the file itself; several download as a ZIP.
Compress by quality never returns a file larger than the original.

A pipeline tool is a saved Studio pipeline opened as a quick tool page. The user builds the
pipeline once, then drops new images into the simple page whenever they need it.

## Built-in tools

A built-in tool is a pipeline tool that ships with Hexlode, on its own page at `/tools/<slug>`.
It looks like a quick tool page: the drop area and images first, then the pipeline's steps and,
for a tool that needs them, the settings of one or two of its nodes, such as the watermark text.
Each page renders on the server, has its own title, description and share card, and offers Open in
the Studio to change the pipeline.

The list stays short on purpose. A job earns a page only when people search for it by name in large
numbers, repeat it, and Hexlode does all of it on the device better than a single quick tool. No
page exists only to catch a search. A tool that follows a platform's rules, such as a marketplace's
photo requirements, names the guidance its numbers come from and the date they were checked. The
list and the reason for each entry live in `apps/web/src/features/built-in-tools/`.

| Tool                       | Job                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| HEIC to JPG                | Turns iPhone HEIC photos into JPEG, upright, keeping their date, camera and location.          |
| WebP to JPG                | Turns WebP images saved from the web into JPEG, with transparency made white.                  |
| JPG to PDF                 | Puts every image on its own page of one PDF, upright, on A4, Letter or the image size.         |
| Instagram without cropping | Fits each photo into a 4:5 or square post 1080 pixels wide, with a blurred or plain border.    |
| Favicon generator          | Makes an ICO file, PNG icons, a web app manifest and the HTML tags from one image.             |
| Watermark photos           | Writes a text watermark on every photo, in a corner or tiled, keeping each format.             |
| Add logo to photos         | Places a logo on every photo at the same corner, size and opacity. Runs once a logo is chosen. |

The home page lists the built-in tools beside the quick tools, in the same groups.

## Studio

The Studio is for desktop screens. Phones and narrow windows get a message that points them to the
quick tools.

### Layout

- A node library lists every node type by category, one line each. The user searches by name or
  description, narrows the list to one category with the filter button beside the search box, and
  rests the pointer on a node to read what it does and what it takes. A click adds the node;
  dragging places it on the canvas. Ctrl K opens the quick add search box. The library folds
  into a rail of node icons to give the canvas more room.
- The pipeline's name shows as plain text, with no icon, in the Studio's header. Clicking it makes
  it editable.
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
- A minimap in the corner shows the whole pipeline in category colours; M shows or hides it. F
  frames the selected nodes, or the whole pipeline when none is selected. A large pipeline can
  zoom out to fit.
- Right-clicking a node, a connection or the empty canvas opens a menu: add a node after this one,
  add an Output, duplicate, disconnect, delete, undo, redo, tidy layout, fit to screen and the
  minimap. Shift and right-click opens the browser's own menu.
- An inspector panel opens when a node is selected. It shows the node's settings, why the sample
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
  shows 100%.
- How the Studio works and its shortcuts are behind a help button, not always on screen.
- A new Studio opens a template picker: Web-ready photos, Photos for email, Remove location, Square
  thumbnails, WebP and AVIF, Responsive image set, Watermark and compress, Instagram carousel, and
  Blank. The picker also imports a `.hexlode` file and opens saved pipelines.
- Each tab keeps its open pipeline as a draft, so a reload does not lose it, while a new tab or
  visit to `/studio` starts at the template picker. A saved pipeline opens at
  `/studio?pipeline=<id>`. For a day, the picker offers to continue the last pipeline with unsaved
  changes from another tab, in case a tab was closed by mistake. Images are not kept; the user adds
  them again.
- The toolbar has icon buttons for a new pipeline, which asks first when there are unsaved changes,
  and for saving, with a dot while changes are unsaved.
- Run stays disabled until the pipeline has images and an Output node, and the canvas offers to add
  the Output node.

### What the canvas shows

The canvas shows real engine data so the user can see the work happening:

- Each node shows a live preview thumbnail of its output for a sample image the user picks; the
  first image added is the sample until the user picks another. Previews run on a copy scaled to
  1024 pixels. The preview updates when a setting changes. The full batch runs only when the user
  presses Run.
- A slim strip of the added images runs along the bottom of the canvas. Clicking one, or the left
  and right arrow keys while nothing is being edited, makes it the sample; the sample is
  highlighted. Only the images in view are drawn, so thousands of images stay light.
- During a run, each node shows a small progress ring and counts (processed, skipped, failed)
  that tick up, with bytes in and out and time. After the run, each node shows its share of the
  run time as a thin bar, so the slow step stands out.
- Only the connections items are passing through animate: dots travel along them, faster and
  denser as more items pass per second. Connections carry small labels: item count, formats such
  as "PNG only", size saved and, while items pass, the rate. Between nodes placed close together
  the label keeps to the count. With reduced motion the dots stay away and counts change at once.
- After a run, a results drawer opens under the canvas with each Output node's results: thumbnails
  with the name and the size before and after, or a table. Results sort by bytes saved and narrow
  to the images that failed or skipped, each with its reason. Long runs show a page at a time.
  The drawer folds away to give the canvas its room.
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
browsers that allow it.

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
| Deduplicate | Drops exact duplicates (the same pixels), or near duplicates by image fingerprint. Waits for every image; duplicates leave by their own output.                                                     | 2     |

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

| Node                | What it does                                                                                                                                                  | Batch |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Convert             | Encodes to WebP, AVIF, JPEG, JPEG XL, PNG or QOI with the encoder's real settings, or keeps each item's format (HEIC becomes JPEG, or PNG with transparency). | 1     |
| Compress to size    | Finds the highest quality that fits a target size such as 200 KB. Kept at each format, it makes HEIC into JPEG.                                               | 1     |
| Optimize PNG        | Makes PNG files smaller without changing pixels.                                                                                                              | 1     |
| Rename              | Names files from a template such as `{name}-{width}w`. The extension follows the format. Output numbers duplicate names.                                      | 1     |
| Output              | Saves items, passes them on, and delivers a ZIP or folder.                                                                                                    | 1     |
| Compare             | Shows a before and after slider and the size difference. Passes items through.                                                                                | 1     |
| Best format         | Encodes several formats and keeps the smallest.                                                                                                               | 3     |
| Responsive set      | Makes several widths and a ready `srcset` HTML snippet. Widths larger than an image become its own width.                                                     | 3     |
| Favicon / App icons | Makes every favicon and app icon size from one image, an ICO file, a web app manifest and the HTML tags.                                                      | 3     |
| Placeholder         | Generates a tiny blurred preview code for websites: a data URI or a BlurHash, with the size and average colour, as JSON.                                      | 3     |
| Palette             | Extracts the main colours as JSON or CSS variables.                                                                                                           | 3     |
| Contact sheet       | Combines many images into one grid image, with file names if wanted. Starts a new sheet when one is full.                                                     | 3     |
| Images to PDF       | Combines images into one PDF, one page each. JPEG files go in as they are.                                                                                    | 3     |

## Saving and sharing pipelines

- Clicking Save stores the pipeline in the browser. The save dialog always shows one line: "Saved in
  this browser only. Clearing site data deletes it; export a .hexlode file to keep a backup."
- Nothing is stored in the browser until the user clicks Save or starts a run.
- A pipeline exports to and imports from a `.hexlode` file. The file is versioned JSON, and older
  versions are migrated on import.
- Share copies a pipeline link: the pipeline file, compressed, after the `#` of a link to Hexlode.
  The part after `#` never reaches the server, so the pipeline is not stored anywhere but the link.
  Opening the link shows the pipeline as a pipeline tool page, with Save and Open in the Studio.
  A pipeline too large for a link, such as one with a big watermark logo, offers its `.hexlode`
  file instead. A damaged or unreadable link says so and opens nothing.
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

## Platform (version 4)

The six ideas of version 4 share one rule: the `.hexlode` file is the product. Every surface below
reads the same file, so a pipeline made in the Studio works everywhere without changes.

### Tool pages

A pipeline becomes a tool by pinning the settings other people may change. Each setting in the
Studio's inspector has a pin, with an optional label, and the Tool page dialog sets the tool's title
and description. Share as a tool copies a pipeline link; opening it shows tool mode: the title and
description, the drop area, only the pinned settings, Run, and Open in the Studio. What a visitor
changes on a tool page is never saved. A tool can also live in the Hub.

### Drop

`<hexlode-drop>` is a form field any website can add. It runs a pipeline on the visitor's device and
uploads the processed images instead of the originals, so a site receives only what it asked for.
The Studio copies the HTML that embeds the open pipeline. Drop is published to npm as
`@hexlode/drop` and loads from a CDN with no build step.

### One engine everywhere

The `hexlode` command runs pipeline files and links on local folders, with native speed and no
browser: `hexlode run`, `hexlode validate` and `hexlode nodes`. It never writes outside its output
folder and never replaces a file unless asked. It runs the core nodes natively; the rest are
listed by `hexlode nodes` as browser-only until they are ported. Still to come:

- `hexlode watch`, which runs a pipeline on new files in a folder without a browser.
- A GitHub Action that runs a pipeline over a repository's images in CI.
- Server runs: the API runs a pipeline on uploaded files and returns a ZIP. Off unless the server
  turns them on.

### Say it

Describe a job in words, and the API composes a pipeline from the built-in nodes with Claude. In the
Studio, the Describe box builds a new pipeline or changes the open one, as one undoable change. The
answer is checked against the node catalogue before anyone sees it. It needs an account, is off
unless the server has a Claude API key, and has a daily limit per user. Still to come: `hexlode mcp`,
an MCP server in the CLI, so AI agents use the same pipelines.

### Autopilot

Rules of a source folder, a saved pipeline and an output folder. While the Autopilot tab is open,
each rule runs new and changed files through its pipeline and writes the results to the output
folder, never replacing a file. Files already in the folder when a rule is made are left alone. It
needs the File System Access API, so it works in Chromium; other browsers get one sentence saying
so. The Studio's pipeline menu opens it.

### The Hub and custom nodes

The Hub is where pipelines are shared. A signed-in user publishes a pipeline, public or unlisted;
anyone can browse and search public pipelines, open them, run them as tools and open them in the
Studio; signed-in users star and fork them. An owner updates or archives their own pipelines.

A custom node is a node someone writes as a WebAssembly module and uploads to the Hub. It runs in a
sandbox with no access to the network, files or the page, within fixed memory, size and time
limits. A pipeline lists the custom nodes it uses, and Hexlode runs only those. Hub custom nodes
show in the Studio's node library. An owner can archive a custom node; pipelines that use it keep
working.

### Accounts and API keys

Accounts exist for the Hub and Say it. Sign-in is with GitHub, Google or a passkey; there are no
passwords. The Account page creates, lists and revokes API keys, which the CLI and other programs
use to call the API.

### Without an API

The web app works with no API at all. The Hub, sign-in, Account and Describe are then hidden, and
everything else runs on the device as before.

## Analytics

Analytics are always on and store nothing in the browser, so the app needs no cookie banner.
Hexlode records detailed product events: runs, image counts, successes, skips, failures with reasons,
timings, the quick tools used, and the shape and settings of pipelines. Analytics never include
file names, paths, pixels, image metadata or text the user types. The app has a short privacy page
that lists what it collects.

## Out of scope for now

- Billing, credits and paid plans. Local processing stays free and unlimited.
- Server runs that keep going after the browser closes, beyond the opt-in runs API.
- HEIC output, animated images and colour-profile conversion.
- Dither and retro effects.
- The Studio on phones.
