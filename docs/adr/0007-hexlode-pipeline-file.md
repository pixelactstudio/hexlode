# The pipeline file

> The `.hexlode` extension this record chose is superseded (2026-12-27) by
> [ADR 0034](./0034-one-json-file-checked-before-it-ships.md): a pipeline file is `<name>.json`.

Pipelines export as versioned JSON. The file carries a schema version, and import migrates older
versions, so every published version must stay readable.
