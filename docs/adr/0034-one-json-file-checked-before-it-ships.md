# One JSON file, checked before it ships

A pipeline is saved as `<name>.json`. The `.hexlode` extension is gone. Autopilot is gone too, which
supersedes [ADR 0028](./0028-autopilot.md). `@hexlode/format` checks a whole pipeline file and lists
every problem with its place, and the SDK brings that check to each step between a developer's
editor and a visitor.

## Plain JSON

- **An extension of its own cost every developer a step.** Bundlers, editors, servers and TypeScript
  read `.json` as it is. A `.hexlode` file had to be renamed to `.hexlode.json` before code could
  import it, and served with a type some servers do not know.
- **The file says what it is.** `format` is `hexlode-pipeline`, so tools find pipeline files by what
  they hold. A name was never proof.
- **Nothing in the file changed.** Files named `.hexlode` still open, in the Studio, the SDK and the
  command. They are the same JSON.

## The check

Opening a file stops at the first reason to refuse it, and drops settings it does not know, so that
a file of a later release still opens. That is right for a visitor and wrong for a developer: a
mistyped `widht` ran at the default width and nobody was told. `checkPipelineFile` lists every
problem, and calls an ignored setting an error. Both use the same finders in `problems.ts`.

| Where           | What checks                                                                          |
| --------------- | ------------------------------------------------------------------------------------ |
| Editor          | The JSON Schema that `$schema` names, served by the website at `/schema/`            |
| Development     | The Vite plugin, on the page; `<hexlode-drop>`, in the console, as it loads          |
| Tests           | `checkPipeline`                                                                      |
| Build and CI    | The Vite plugin, and the `hexlode-sdk check` command for every other tool            |
| A visitor's use | `runPipeline` rejects with every problem; what only a developer can mend still runs  |

- **A mistake that still runs does not stop a visitor.** They cannot mend it, and would lose their
  upload. The console names it.
- **The command and the plugin are in `@hexlode/sdk`.** Sites have it already. The `hexlode` command
  is a separate download that JavaScript projects do not have.
- **The plugin needs no Vite types or dependency.** It names the few parts it uses, and a test
  installs it beside the oldest and the newest Vite it supports.

## Held in place by CI

- `packages/conformance/checks.json` lists broken and sound files with their verdicts. Both engines
  run it, so they refuse the same files with the same codes.
- `packages/sdk/scripts/test-package.mjs` packs the packages as npm would, installs them in a site
  outside the workspace and uses them in Node.js, TypeScript, a Vite build, its dev server and from
  another origin. CI runs it on every change, and a release runs it before it publishes.
- Every pipeline the website ships, and every one in the docs, has to pass the check.

## Costs

- A project's `.json` files are all read once to find pipelines, installed packages and build output
  apart.
- The plugin covers Vite. Other bundlers get the command, before a build, and the console.
