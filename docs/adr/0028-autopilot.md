# Autopilot runs pipelines on folders while a tab is open

> Superseded (2026-12-27) by [ADR 0034](./0034-one-json-file-checked-before-it-ships.md): Autopilot was removed.

Autopilot at `/autopilot` keeps rules of a source folder, a saved pipeline and an output folder.
While the tab is open, each rule looks at its source folder every ten seconds, runs the files added
or changed since it last looked through the pipeline with the same engine and run plumbing as every
other page, and writes the outputs into the output folder. `hexlode watch` in the CLI is the native
counterpart for machines that should watch folders without a browser.

## Decisions and reasons

- **The File System Access API, so Chromium only.** `showDirectoryPicker` is the only way a page
  can read and write a folder the user chose. Other browsers see one sentence saying so and no
  controls, rather than a page that half works.
- **Handles in IndexedDB, permission on a click.** Folder handles survive a reload only in
  IndexedDB. After a reload the browser may ask again before the page reads the folders; the rule
  then shows Needs permission and an Allow folders button, because the browser only asks during a
  click.
- **Polling, bounded.** The page lists the top of each source folder every ten seconds and
  remembers each file by name, size and date in IndexedDB, so a file runs again only when one of
  them changes. Each look runs at most 25 files, reads at most 5,000 entries and leaves files over
  200 MB alone; each rule remembers at most 5,000 files. The bounds are in
  `features/autopilot/constants.ts`.
- **Files already in the folder are not new.** A rule starts by remembering what the folder holds,
  so adding a rule never runs a whole archive by surprise.
- **Outputs never replace a file.** A taken name gets a counter before its extension,
  `photo.webp`, `photo-1.webp`. Every delivery into a folder keeps this rule, in
  `@hexlode/host-browser`. Every Output node of the pipeline delivers into the rule's folder. The
  output folder may not be the source folder, which would run its own outputs again.
- **Failed files count as seen.** A file that fails runs again once it changes, rather than at
  every look.

## Costs

- Nothing runs while the tab is closed or the computer sleeps; `hexlode watch` covers that.
- Polling costs a folder listing every ten seconds even when nothing changed. The File System
  Observer API would remove it once it ships widely.
- Only the top of the source folder is watched, not its subfolders.
