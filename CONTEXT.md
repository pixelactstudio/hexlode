# Hexlode

Hexlode processes images through quick tools for single jobs and a Studio for building branching
pipelines. The same pipeline file also runs as a tool, inside other websites, from the command line
and on a server.

## Language

### Surfaces

**Quick tool**:
A single-purpose page (Convert, Compress, Resize, Crop, Rotate, Strip metadata) that runs a fixed pipeline.
_Avoid_: converter, feature page

**Pipeline tool**:
A saved pipeline opened as a quick tool page, without the canvas.
_Avoid_: custom tool, app

**Built-in tool**:
A pipeline tool that ships with Hexlode, on its own page at `/tools/<slug>`, for a job people
search for by name and repeat.
_Avoid_: preset, landing page, recipe

**Studio**:
The desktop editor where users build pipelines on a canvas.
_Avoid_: canvas (as the product name), workspace, editor

**Colour mode**:
Dark, light or the system's; which of the theme's two palettes a page uses.
_Avoid_: theme (the theme is the whole design: colours, type and shapes), dark mode toggle

### Pipelines

**Pipeline**:
A graph of connected nodes that describes how items are processed.
_Avoid_: recipe, workflow, graph

**Node**:
One processing step in a pipeline, of a given node type such as Resize or Convert.
_Avoid_: operation, block, tool

**Connection**:
A link from one node's output to another node's input.
_Avoid_: edge, wire, link

**Branch**:
The path of nodes after one output of a node.
_Avoid_: route, lane

**Template**:
A ready-made pipeline offered when the Studio opens.
_Avoid_: preset, example

**Draft**:
The pipeline open in a Studio tab, kept in that tab's session storage so a reload does not lose
it, while a new tab starts fresh. The last draft with unsaved changes is also kept in local storage
for a day, for a new tab to offer. It holds nodes, settings and the name, never images.
_Avoid_: autosave, backup

**Pipeline file**:
A pipeline exported as a `.hexlode` file.
_Avoid_: recipe file, export

**Pinned setting**:
A setting of one node that the pipeline file lists under `tool`, for people who use the pipeline as
a tool to change without opening the Studio.
_Avoid_: exposed setting, parameter

**Tool**:
A pipeline whose file has a `tool`: a title, an optional description and pinned settings. It opens
in tool mode, which shows only the pinned settings, where a pipeline tool shows every step.
_Avoid_: widget, app, form

**Requirements**:
The custom nodes a pipeline file lists under `requires.customNodes`, each by id and SHA-256. A host
runs only the custom nodes listed there.
_Avoid_: dependencies, imports

**Custom node**:
A node whose type is `custom:<sha256>`, run from a WebAssembly module that the pipeline file names
under `requires`. Only listed custom nodes are allowed.
_Avoid_: plugin, extension

**Custom node ABI**:
The exports a custom node's module must have and how a host calls them; version 1 is the only one.
_Avoid_: plugin API, interface

**Unloaded custom node**:
A custom node the app knows from a pipeline's `requires` but whose module it has not fetched yet.
Its pipeline still opens and checks; it runs once the module is loaded and matches its SHA-256.
_Avoid_: missing node, placeholder node

**Custom node loader**:
What fetches a custom node's module from the Hub, checks it against its SHA-256 and keeps it for
the next run.
_Avoid_: module cache, downloader

**Node catalogue**:
What `@hexlode/format` knows about each built-in node type: its ports, settings schema and
defaults, without how it runs. The engine adds the behaviour.
_Avoid_: registry (the registry is the engine's runnable nodes)

**Pipeline link**:
A link to Hexlode that carries a whole pipeline file, compressed, after its `#`.
_Avoid_: share URL, permalink

### Running

**Run**:
One execution of a pipeline over a set of input items.
_Avoid_: job, batch, execution

**Server run**:
A run the API does on uploaded files with the native engine, returning the delivered files as a
ZIP. Off unless the server turns it on.
_Avoid_: cloud job, remote run

**Run slot**:
One of the fixed number of server runs an API process does at once. A run that finds no free
slot is refused with a time to retry, never queued.
_Avoid_: worker, queue position

**Native binding**:
The native engine built as a Node-API addon (`hexlode-napi`), which the API loads for server runs.
_Avoid_: native module, addon (alone), FFI layer

**Watch state file**:
The file `hexlode watch` keeps of the files it has processed, so a restart does not repeat them.
_Avoid_: cache, database, journal

**Allowed folder**:
A folder given to `hexlode mcp` with `--allow`. Every path an MCP tool reads or writes must be
inside one.
_Avoid_: root, sandbox, workspace

**Item**:
One unit that flows through a pipeline: an image, data (JSON or text) or a document (PDF or ICO).
_Avoid_: file, asset

**Document**:
An item that is a finished file Hexlode makes but does not edit further, such as a PDF or an ICO
icon file.
_Avoid_: binary, attachment

**Accepts**:
The kinds and formats of items a node can process.
_Avoid_: supports, input types

**Refused**:
A file the Files node turns away before the run because no branch accepts it, or a connection the Studio turns away.
_Avoid_: rejected, blocked

**Skipped**:
An item that a node cannot accept, so it does not enter that branch.
_Avoid_: ignored, dropped, filtered

**Failed**:
An item a node accepted but could not process.
_Avoid_: errored, broken

**Combining node**:
A node that waits for every upstream item and then runs once over all of them, such as Contact
sheet, Images to PDF or Deduplicate.
_Avoid_: gather node, aggregate node, merge node

**Step cache**:
A node's stored results from its last run, reused when nothing upstream changed.
_Avoid_: intermediate, snapshot

**Sample image**:
The image the Studio uses to render live previews on nodes, picked from the sample strip under
the canvas.
_Avoid_: preview image, test image

**Viewer**:
The panel below the Studio canvas that shows the selected node's output on the sample image at full
preview size, alone, compared with a split, or as a diff.
_Avoid_: lightbox, preview pane, inspector preview

**Results drawer**:
The panel under the Studio's canvas that lists what each Output node saved after a run.
_Avoid_: results panel, output list

**Estimate**:
The predicted work and duration of a run, shown before it starts.
_Avoid_: forecast, quote

### Delivery

**Output node**:
A node that saves every item reaching it and passes the item on unchanged.
_Avoid_: download node, sink, export node

**Delivery**:
What an Output node hands to the user when its items are complete: a ZIP or files in a folder.
_Avoid_: download, bundle

### Platform

**Hub**:
The shared library of published pipelines and custom nodes, served by the API.
_Avoid_: marketplace, gallery, store

**Hub pipeline**:
A pipeline file published to the Hub under a slug, with a title, a description and a visibility.
_Avoid_: listing, post

**Visibility**:
Who can read a Hub pipeline: public (listed and searchable) or unlisted (opens only by its link).
_Avoid_: privacy, access level

**Star**:
A signed-in user's mark on a Hub pipeline; the Hub sorts by star count.
_Avoid_: like, favourite, bookmark

**Fork**:
A copy of someone's Hub pipeline published as a new Hub pipeline owned by the user who forked it.
_Avoid_: clone, duplicate, remix

**Archive**:
Taking a Hub pipeline or custom node off the Hub by its owner. An archived pipeline answers as
missing; an archived custom node leaves the list but stays readable by hash, so pipelines that use
it keep working.
_Avoid_: delete, unpublish

**Account**:
A person signed in with GitHub, Google or a passkey, who owns Hub pipelines, custom nodes and API
keys.
_Avoid_: user profile, login

**API key**:
A secret starting `hxl_` that lets a program call the API as its account. Keys are created and
revoked only from a signed-in session.
_Avoid_: token, access token

**Say it**:
Composing a pipeline from a description in words, which the API does with Claude and checks against
the node catalogue.
_Avoid_: AI builder, prompt to pipeline, compose (outside the route's name)

**Describe**:
The Studio's box for Say it, which builds a new pipeline or changes the open one in one undoable
step.
_Avoid_: chat, assistant

**Drop**:
`<hexlode-drop>`, a form field for other websites that runs a pipeline on the visitor's device and
uploads the processed images instead of the originals.
_Avoid_: widget, uploader, embed

**Autopilot**:
Rules that run a saved pipeline on new files in a source folder and write the outputs to an output
folder, while the Autopilot tab is open or, natively, through `hexlode watch`.
_Avoid_: watcher, automation, sync

**Rule**:
One Autopilot entry: a source folder, a saved pipeline and an output folder.
_Avoid_: job, task, watch

### Engines

**Browser engine**:
The engine that runs pipelines in browsers, in `@hexlode/core`. It is the reference the native
engine copies.
_Avoid_: web engine, JS engine

**Native engine**:
The engine in Rust that runs pipelines outside a browser: in the `hexlode` command and for server
runs.
_Avoid_: Rust engine, CLI engine, server engine

**Conformance case**:
A pipeline file, input fixtures and the outputs every engine must produce from them, checked on
decoded files rather than bytes.
_Avoid_: golden test, snapshot, parity test

**Support table**:
`support.json` in the conformance package: for every node type, which engines run it and, when one
does not, why.
_Avoid_: feature matrix, compatibility list

**Limits**:
The largest file, pixel count and side a decoder accepts, checked before any pixels are allocated.
_Avoid_: caps, quotas (a quota is a daily allowance of Say it prompts)

**Header**:
What a file says about its image before decoding: format, width, height and the orientation still
to apply.
_Avoid_: probe, info

**Orientation still to apply**:
The EXIF orientation (1 to 8) a decoded image still needs to display upright. It is 1 when the
decoder turned the pixels itself, as for HEIC.
_Avoid_: rotation, EXIF rotation

**Upright orientation**:
Orientation 1: pixels that display as they are stored.
_Avoid_: normal, default rotation

**Metadata part**:
One kind of metadata an image carries: EXIF, XMP or the colour profile (ICC).
_Avoid_: tag, block, chunk

**Dropped part**:
A metadata part that a format cannot hold, left out when the file is written, with a run warning.
_Avoid_: lost metadata, stripped part

**Strip keep**:
The settings of Strip metadata: what to remove (everything, location only, or everything except
the copyright) and whether to keep the colour profile.
_Avoid_: strip options, strip mode (the mode is one half of it)

**In-place metadata edit**:
Changing an image's metadata by rewriting its container without decoding or re-encoding the
pixels.
_Avoid_: re-tagging, metadata re-encode

### Repository

**Workspace**:
One package of the monorepo in `apps/`, `packages/` or `tooling/`, with its own `package.json`.
Not the Studio.
_Avoid_: project, module, repo

**Catalog**:
The versions in `pnpm-workspace.yaml` that several workspaces share. Not the node catalogue.
_Avoid_: shared versions, version list
