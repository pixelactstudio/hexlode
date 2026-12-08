# Tool pages pin settings in the pipeline file

A pipeline becomes a tool by naming, in its own file, the settings people may change. Pipeline file
version 2 has an optional `tool` field: a title, an optional description and a list of pinned
settings, each a node id, a settings key and an optional label. The Studio edits it beside the
nodes: each setting a tool page can show has a pin button in the inspector, with a label field once
pinned, and the pipeline menu opens a Tool page dialog for the title and description and offers
Share as a tool. Pins, labels, the title and the description are undoable changes of the Studio
store like any edit to the graph, and removing a node removes its pins.

A pipeline link or a saved pipeline that has a `tool` opens in tool mode: the tool's title and
description, the drop area, only the pinned settings under their labels, Run, and Open in the
Studio. A pipeline without `tool` keeps its usual page with every step. Values a visitor changes
change the pipeline that page runs and nothing else; the link and the saved pipeline stay as they
were, so the next visitor gets the tool as it was shared.

## Decisions and reasons

- **The tool lives in the file, not beside it.** A link, an export, a saved pipeline and a Hub
  entry carry one document, so a tool shared any of these ways keeps its pins, and the native
  engine and the CLI read the same field. No second format or store has to stay in step.
- **Pins name settings keys, not paths into them.** A pin is one top-level key of a node's
  settings, which `@hexlode/format` can check against the node catalogue (`validateTool`). An
  encoder's options, such as Convert's JPEG settings, pin as one group of fields.
- **The control comes from the settings schema.** The web app reads each pinned key's zod schema
  from the node catalogue: booleans become switches, enums choices, bounded numbers sliders or
  number fields, colours colour fields, strings text fields. Settings no generic control can show,
  such as Filter rules or a watermark logo, cannot be pinned, so a tool never shows a field that
  does not work. Custom nodes, which have no zod schema here, get a control from their value's type.
- **Changes on a tool page are never saved.** A tool page is for using the pipeline. Changing the
  pipeline is the Studio's job, one click away.
- **Analytics count pins and node types only.** Titles, descriptions and labels are text people
  typed and stay out of events.

## Costs

- A tool's controls are generic. A setting whose Studio form does more than one field can show,
  such as Resize's mode with the fields that follow it, shows as separate pins.
- Pinning only top-level keys means a single value inside a group, such as JPEG quality alone,
  pins with the rest of its group.
- Up to 24 pins and a title of 80 characters keep links short; a pipeline that needs more is a
  pipeline, not a tool.
