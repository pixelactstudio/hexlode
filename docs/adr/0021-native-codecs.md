# Native codecs are Rust crates, with libwebp and libdeflate built from source

The native engine reads and writes images through `crates/hexlode-codecs`. It decodes the seven
formats the web app opens (JPEG, PNG, WebP, AVIF, JPEG XL, QOI and HEIC) to 8-bit RGBA, and encodes
the six it writes (JPEG, PNG, WebP, AVIF, JPEG XL and QOI) with the web app's default settings. The
crate also decodes GIF, BMP and TIFF, but neither engine takes them as items: the web app refuses
them at file intake, and the native engine fails them with `unsupported_format`, so both engines
accept the same files. Opening them in Hexlode is a later decision for both engines at once. It reads, strips and sets EXIF, XMP and ICC metadata in place, by the same rules
as the browser engine, so both engines give the same files for the same pipeline.

Every decoder and encoder is a Rust crate. Two C libraries remain, each compiled from source by
its `-sys` crate and each behind a feature that is on by default: libwebp for lossy WebP encoding
(`webp-lossy`) and libdeflate inside oxipng (`oxipng`). The AVIF codecs (`avif`) and the HEIC
decoder (`heic`) are default features too. Without any of them the crate still builds: WebP is
written lossless only, PNG is written by the `png` crate, and AVIF or HEIC report that they are not
supported.

| Format  | Decoder                                | Encoder                              | Licences                                             |
| ------- | -------------------------------------- | ------------------------------------ | ---------------------------------------------------- |
| JPEG    | zune-jpeg 0.5                          | jpeg-encoder 0.7                     | MIT, Apache-2.0 or Zlib; (MIT or Apache-2.0) and IJG |
| PNG     | png 0.18                               | oxipng 10 with libdeflate            | MIT or Apache-2.0; MIT, libdeflate MIT               |
| WebP    | image-webp 0.2                         | libwebp 1.6 through libwebp-sys 0.14 | MIT or Apache-2.0; BSD-3-Clause                      |
| AVIF    | avif-decode 3 with rav1d, avif-parse 2 | ravif 0.13 with rav1e                | BSD-3-Clause, BSD-2-Clause, MPL-2.0                  |
| JPEG XL | jxl-oxide 0.12                         | jixel 0.5                            | MIT or Apache-2.0; BSD-3-Clause or Apache-2.0        |
| QOI     | qoi 0.4                                | qoi 0.4                              | MIT or Apache-2.0                                    |
| GIF     | gif 0.14, first frame                  | none                                 | MIT or Apache-2.0                                    |
| HEIC    | zune-heic 0.5                          | none                                 | MIT, Apache-2.0 or Zlib                              |
| BMP     | zune-bmp 0.5                           | none                                 | MIT, Apache-2.0 or Zlib                              |
| TIFF    | tiff 0.11                              | none                                 | MIT                                                  |

Metadata is read and rewritten by the crate's own code, ported from the browser engine: JPEG APP
segments, PNG chunks, WebP RIFF chunks, JPEG XL container boxes, and the `meta` items of AVIF and
HEIC. Nothing is re-encoded to change metadata.

## Why

- **One behaviour in both engines.** The crate follows the browser engine rather than each
  library's defaults: the same encoder settings (JPEG quality 90, progressive, 4:2:0; WebP quality
  90, method 4; AVIF quality 70; JPEG XL quality 90, effort 7), the same metadata rules, and the
  same orientation handling. EXIF orientation is reported, not applied, except where the decoder
  turns the pixels itself: HEIC by `irot` and `imir` ([ADR 0016](./0016-heic-decoder.md)), JPEG XL
  by its codestream, TIFF by its tag. In those cases the orientation reported is 1, so nothing turns
  the pixels twice.
- **Untrusted files.** The engine runs on people's machines and in CI, with files from
  anywhere. Memory-safe decoders shrink what a hostile file can reach. Every size is checked
  against `Limits` before pixels are allocated, each decoder gets a memory budget, AVIF frame sizes
  are read from the AV1 sequence header before rav1d allocates, metadata parsing is bounded in
  items, extents and work, and a panic inside a library is caught and returned as an error.
- **Lossy WebP needs libwebp.** No Rust crate encodes lossy WebP. libwebp-sys builds the libwebp
  release it vendors, with no system library and no pkg-config, so the version is pinned by the
  lockfile. The FFI is one small module, the only one allowed `unsafe`.
- **oxipng is the PNG optimiser the web app uses.** The browser engine runs oxipng through jSquash
  ([ADR 0002](./0002-jsquash-wasm-codecs.md)), so the native engine uses the same crate and its
  presets give the same files. In both engines, a PNG that no node encoded is written at level 0,
  and Convert and Optimize PNG use their own level.
- **No CMake.** Every C dependency builds with the `cc` crate. HEIC needs no libheif.

## Considered options

- **The `webp` crate (0.3).** It wraps an old libwebp-sys whose vendored libwebp predates the fix
  for CVE-2023-4863, the heap overflow exploited in the wild through WebP images. Calling
  libwebp-sys 0.14 directly gives a current libwebp.
- **jpegxl-rs (libjxl).** The bindings are GPL-3.0, and libjxl needs CMake and a C++ toolchain.
  jxl-oxide decodes and jixel encodes in pure Rust. jixel's newer `function_fields` syntax is not
  yet read by jxl-oxide, so the encoder uses the portable syntax every decoder reads.
- **libheif-rs (libheif and libde265).** LGPL-3.0, linked into a single binary, and built with
  CMake. zune-heic decodes HEVC in Rust and joins grid tiles itself.
- **The imazen codec crates.** They cover several formats in one place, but under AGPL-3.0, which
  the server deployment cannot accept.
- **The `image` crate.** It bundles most of these decoders but not their limits, metadata or
  encoder settings, and it would pull every format's dependencies into one feature set. The crate
  uses the same underlying libraries directly.
- **libavif with dav1d and aom.** C and C++ with CMake. rav1d (a Rust port of dav1d) and rav1e
  cover decoding and encoding.

## Consequences

- **Build tools.** Release builds need a C compiler for libwebp and libdeflate: GCC or Clang on
  Linux, Xcode's Clang on macOS, MSVC on Windows. Static Linux builds for musl need a musl C
  toolchain (for example `musl-gcc` or a `cargo zigbuild` toolchain) so the C objects link. On
  x86_64, rav1e and rav1d build their assembly kernels with NASM, which must be on `PATH`; arm64
  uses the compiler's own assembler. The crate needs Rust 1.98, which avif-decode 3 requires.
- **macOS.** zune-heic compiles a VideoToolbox path on Apple targets, so the binary links that
  framework. The crate turns the path off at run time, so pixels match the other platforms.
- **HEIC grids.** zune-heic places grid tiles at the size of their coded pictures and ignores a
  tile's own `clap`, `irot` and `imir`, which libheif's encoder uses to crop padded tiles. The
  crate joins those grids itself, as libheif does: zune-heic decodes each tile on its own, and the
  crate places the tiles at their output size and applies the grid's transformations. zune-heic
  still decodes single images and grids of plain tiles whole, with its parallel tile decoding.
- **Licences.** jpeg-encoder carries the IJG licence because its code derives from libjpeg, so
  `deny.toml` must allow `IJG`, and the binary's notices must include the IJG statement.
  avif-parse is MPL-2.0, file-level copyleft that permits static linking. The rest are MIT,
  Apache-2.0, BSD or Zlib.
- **Patents.** HEVC is covered by patents licensed through pools such as Access Advance and Via LA,
  and their terms can cover software decoders a product distributes. The native binary ships an
  HEVC decoder in zune-heic, as the web app ships libde265 (ADR 0016), free and without encoding.
  This is a risk the maintainer accepts or rejects; building without the `heic` feature removes the
  decoder and nothing else depends on it.
- **Gaps against the browser.** ravif has no lossless mode, so lossless AVIF, which the web app
  offers, is not supported; `hexlode` refuses such a pipeline before it runs. ravif also writes
  4:4:4 only, so AVIF chroma subsampling and sharp YUV change nothing: the file keeps more colour
  detail than 4:2:0 asks for, and is somewhat larger. Every other encoder setting of the web app is
  applied. For GIF, BMP and TIFF, which only the crate decodes, GIF gives its first frame only, and
  their metadata is neither read nor edited. JPEG XL metadata is written into the container without
  the colour profile, which JPEG XL keeps in its codestream. A JPEG XL file whose codestream is
  rotated reports its EXIF orientation as upright, where browsers turn such files twice.
- **Panics.** Caught panics depend on unwinding. A binary built with `panic = "abort"` would end on
  a library panic instead of returning an error, so release profiles keep unwinding.
- **rav1d from Git.** A panic inside a C-style entry point cannot unwind, and rav1d 1.1.0 has one
  on any frame that fails to decode with one frame context, as avif-decode runs it. The workspace
  patches rav1d to a fixed revision of its main branch, which is 1.1.1, the one Git source
  `deny.toml` allows. The patch goes once 1.1.1 is on crates.io.
