# Conformance cases

Hexlode has two engines: the browser engine in TypeScript and the native engine in Rust. A
conformance case is a pipeline, its input files and the outputs it must deliver. Every case is
meant for both engines, so a Pipeline file gives the same results wherever it runs (ADR 0020).

Two runners read these files and check the same things:

- The browser runner is `src/__tests__/conformance.browser.test.ts`, which runs every case through
  `@hexlode/core` in headless Chromium (Vitest browser mode). CI runs it with
  `pnpm --filter @hexlode/conformance test`.
- The native runner is `crates/hexlode-engine/tests/conformance.rs`. It runs with `cargo test`.

`checks.json` holds the engines to the same verdicts: `src/__tests__/checks.browser.test.ts` and
`crates/hexlode-format/tests/checks.rs` both read it. A new reason to refuse a file gets a line there.

## Layout

```
packages/conformance/
  support.json          which engines run each node type
  checks.json           broken and sound pipeline files, and what checking each one says
  fixtures/             input files shared by every case
  cases/<case name>/
    case.json           the inputs and the expected outputs
    pipeline.json       the Pipeline file
```

The fixtures are 48 by 32 pixels, red on the left half and blue on the right half, made by
`scripts/generate-fixtures.mjs`:

| Fixture        | Contents                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `photo.jpg`    | EXIF with orientation 1, make, artist `Ada Example`, copyright `(c) 2026 Ada Example`, date and GPS |
| `oriented.jpg` | The same EXIF with orientation 6 and no GPS                                                         |
| `motion.jpg`   | `photo.jpg` as a motion photo: the picture again and a video with a position follow its end         |
| `location.png` | A PNG with the `photo.jpg` EXIF, GPS included                                                       |
| `alpha.png`    | A PNG whose top half is transparent                                                                 |
| `red.png`      | Plain red, without metadata                                                                         |
| `blue.png`     | Plain blue, without metadata                                                                        |
| `photo.png`    | A PNG without metadata                                                                              |
| `speckled.png` | Colour noise under a transparent top quarter, far smaller as JPEG than without loss                 |
| `broken.png`   | `photo.png` with its image data zeroed, so it has a good header and does not decode                 |

## `support.json`

```json
{
  "version": 1,
  "nodes": {
    "resize": { "browser": true, "native": true },
    "text-watermark": { "browser": true, "native": false, "reason": "Needs font rendering." }
  }
}
```

- `version`: the format of this file, 1.
- `nodes`: one entry per node type in the catalogue, keyed by type.
  - `browser`: whether the browser engine runs the node. Always `true` today.
  - `native`: whether the native engine runs it.
  - `reason`: why an engine does not run it. Required when `browser` or `native` is `false`. A
    native node whose output differs slightly from the browser's, such as one that resizes with
    another filter or draws text with another font, keeps `native: true` and says how in `reason`.

Both runners check that the table lists every node type in the catalogue and nothing else, and each
holds its own column to its engine's registry: `browser` to the browser engine's, `native` to the
native engine's. A case runs in an engine only when that engine runs every node the case uses; each
runner lists the cases it skips. The browser runner names a skipped case with the node types it
waits for.

## `case.json`

```json
{
  "description": "What the case shows, in one or two sentences.",
  "pipeline": "pipeline.json",
  "inputs": [{ "fixture": "photo.jpg", "name": "trip/photo.jpg" }],
  "expect": {
    "status": "complete",
    "outputs": [
      {
        "node": "output",
        "path": "trip/photo.webp",
        "format": "webp",
        "width": 48,
        "height": 32,
        "metadata": { "exif": true, "gps": false, "orientation": 1, "copyright": "(c) 2026 Ada Example" },
        "pixels": [{ "x": 8, "y": 16, "rgba": [255, 0, 0, 255], "tolerance": 40 }]
      }
    ],
    "failures": [{ "node": "convert", "code": "unsupported_format" }],
    "warnings": ["metadata_dropped"]
  }
}
```

- `description`: what the case shows.
- `pipeline`: the Pipeline file, relative to the case folder.
- `inputs`: the source items, in order. `fixture` names a file in `fixtures/`; `name` is the
  item's relative path, which delivered names start from.
- `expect.status`: how the run ends: `complete`, `cancelled`, `timed-out` or `failed`.
- `expect.outputs`: every delivered file, and nothing else.
  - `node`: the Output node that delivered it.
  - `path`: its delivered path, after duplicate names are numbered.
  - `format`: the file's format. Images (`jpeg`, `png`, `webp`, `avif`, `jxl`, `qoi`) are decoded;
    `pdf`, `ico`, `json` and `text` are read from their bytes.
  - `width`, `height`: an image's stored size. Required for images, not allowed for the others.
  - `maxBytes`: the most bytes the file may have.
  - `pages`: a PDF's page count.
  - `entries`: an ICO file's images, each as `[width, height]`, in order.
  - `json`: values a JSON file must hold. Objects match when every listed key matches, so a case
    lists only the keys it checks; arrays match item by item.
  - `contains`: strings a JSON or text file must contain. Both must be UTF-8.
  - `metadata`: facts about the file's metadata. Each key is optional; a missing key is not
    checked.
    - `exif`, `xmp`, `icc`: whether the block is present.
    - `orientation`: the EXIF orientation tag, 1 when the file has none.
    - `gps`: whether the EXIF block holds GPS data.
    - `copyright`, `artist`: the EXIF text.
  - `encoding`: how a JPEG or PNG was written. Each key is optional; a missing key is not checked.
    - `progressive`: whether a JPEG has a progressive frame header.
    - `chroma`: a JPEG's chroma subsampling, `420` or `444`.
    - `interlaced`: whether a PNG is Adam7 interlaced.
  - `pixels`: pixels to check, in upright coordinates (after the file's orientation tag). Each
    channel may differ from `rgba` by at most `tolerance`, which defaults to 0. Lossy formats
    need a tolerance.
- `expect.failures`: every item failure, as the node and the error code. Defaults to none. The
  browser engine reports failures without codes, so the browser runner compares the failing nodes
  only.
- `expect.warnings`: warning codes that must appear. Other warnings are allowed.

## Adding a case

1. Make a folder under `cases/` named after what the case shows.
2. Build the pipeline in the Studio and export it as `pipeline.json`, or write it by hand.
3. Write `case.json`. Use the fixtures, or add a new fixture to `scripts/generate-fixtures.mjs`
   and copy it here.
4. Run the case in both engines. A node the native engine does not run yet keeps the case
   browser-only until it does.
