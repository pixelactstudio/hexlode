# Hexlode

Hexlode processes images in the browser, through quick tools for single jobs and a Studio for
building branching pipelines.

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

**Custom node**:
A node whose type is `custom:<sha256>`, run from a WebAssembly module that the pipeline file names
under `requires`. Only listed custom nodes are allowed.
_Avoid_: plugin, extension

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
