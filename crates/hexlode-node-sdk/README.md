# hexlode-node-sdk

Write Hexlode custom nodes in Rust. A custom node is a WebAssembly module with no imports that turns
one image into another. The Studio runs it in the browser, and the CLI and the API run it natively
through `hexlode-wasm-host`. Every host checks it with the same rules (ADR 0023).

## Write a node

Make a library crate that builds as a `cdylib`:

```toml
[package]
name = "posterize-node"
version = "1.0.0"
edition = "2024"

[lib]
crate-type = ["cdylib"]

[dependencies]
hexlode-node-sdk = { git = "https://github.com/pixelactstudio/hexlode" }
serde = { version = "1", default-features = false, features = ["derive"] }

[profile.release]
# WebAssembly cannot unwind, and the wasm32 standard library is built to abort.
panic = "abort"
opt-level = "s"
lto = true
```

Then write the process function and the manifest in `src/lib.rs`, and let `hexlode_node!` write
the exports:

```rust
#![cfg_attr(target_arch = "wasm32", no_std)]

use hexlode_node_sdk::{Image, codes, hexlode_node, parse_settings};
use serde::Deserialize;

const MANIFEST: &str = r#"{
  "name": "Posterize",
  "version": "1.0.0",
  "description": "Reduces each colour channel to a number of evenly spaced levels.",
  "settings": {
    "type": "object",
    "properties": {
      "levels": { "type": "integer", "title": "Levels", "minimum": 2, "maximum": 16, "default": 4 }
    }
  }
}"#;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    #[serde(default = "default_levels")]
    levels: u8,
}

fn default_levels() -> u8 {
    4
}

fn process(settings: &[u8], mut image: Image) -> Result<Image, i32> {
    let Settings { levels } = parse_settings(settings)?;
    if !(2..=16).contains(&levels) {
        return Err(codes::BAD_SETTINGS);
    }
    let steps = u16::from(levels - 1);
    for pixel in image.pixels_mut() {
        for channel in &mut pixel[..3] {
            let step = (u16::from(*channel) * steps + 127) / 255;
            *channel = (step * 255 / steps) as u8;
        }
    }
    Ok(image)
}

hexlode_node!(manifest = MANIFEST, process = process);
```

`examples/invert.rs` and `examples/posterize.rs` are complete nodes.

### The process function

`fn(&[u8], Image) -> Result<Image, i32>` gets the settings as UTF-8 JSON and the input image, and
returns the output image. An `Image` holds RGBA8 pixels with straight alpha, row by row from the top
left. `Image::new(width, height, rgba)` checks that `rgba` holds `width * height * 4` bytes. The
output may have a different size from the input.

Return `Err(code)` with a positive code to fail. The host reports it as `guest_error` with that
code. The SDK's codes are in `codes`: `BAD_SETTINGS` (1), `BAD_INPUT` (2), `BAD_IMAGE` (3) and
`BAD_OUTPUT` (4). Start a node's own codes at `codes::FIRST_NODE_CODE` (100).

### The manifest

The manifest is JSON with exactly four fields:

- `name`: 1 to 60 characters, not blank.
- `version`: `MAJOR.MINOR.PATCH`, with an optional `-prerelease`, up to 32 characters.
- `description`: up to 500 characters, and may be empty.
- `settings`: `{ "type": "object", "properties": { ... } }`, with optional `title`,
  `description` and `required`.

Each setting has a `type` of `number`, `integer`, `string` or `boolean`, and may have a `title` (1
to 80 characters) and a `description`. Numbers may have `minimum`, `maximum`, `enum` and `default`.
Strings may have `enum` and `default`, up to 1000 characters each. Booleans may have `default`. A
node has at most 32 settings, and each key is a letter, then letters, digits or underscores. Any
other keyword is refused, including `additionalProperties`. The whole manifest is at most 16 KB.

### Settings

Before every call the host checks the settings against the manifest. It refuses keys the manifest
does not describe and values outside their type, range or `enum`. It fills in every default, and
writes whole numbers without a fraction, so `{}` reaches the posterize node as `{"levels":4}`. The
settings are at most 16 KB.

Keep `#[serde(deny_unknown_fields)]`, the defaults and the range checks in the node anyway. The
node then behaves the same in its own tests.

## Test it

`hexlode_node!` writes the exports only on wasm32. On other targets it only checks the types, so
`cargo test` runs on your machine and can call the process function directly:

```rust
#[test]
fn two_levels_make_each_channel_black_or_white() {
    let image = Image::new(1, 1, vec![100, 200, 0, 128]).unwrap();
    let output = process(br#"{"levels":2}"#, image).unwrap();
    assert_eq!(output.rgba(), &[0, 255, 0, 128]);
}
```

## Build it

A module's memory must declare a maximum of at most 512 MB, or every host refuses it with
`out_of_memory`. Rust's wasm32 target declares none by default, so tell the linker in
`.cargo/config.toml` beside `Cargo.toml`:

```toml
[target.wasm32-unknown-unknown]
# 512 MB, the most memory a custom node may declare.
rustflags = ["-C", "link-arg=--max-memory=536870912"]
```

Then build:

```sh
rustup target add wasm32-unknown-unknown
cargo build --target wasm32-unknown-unknown --release
```

The module is `target/wasm32-unknown-unknown/release/posterize_node.wasm`. It must be at most 4 MB.
A `RUSTFLAGS` environment variable replaces the flags in `.cargo/config.toml`, so add the linker
argument to it when you set one.

In this repository, build the examples with:

```sh
cargo build -p hexlode-node-sdk --examples --target wasm32-unknown-unknown --release \
  --config 'profile.release.panic="abort"' \
  --config 'target.wasm32-unknown-unknown.rustflags=["-C", "link-arg=--max-memory=536870912"]'
```

The overrides are needed because the workspace's release profile unwinds for the codecs, and the
workspace sets no wasm32 linker flags.

### `no_std` and `std`

A node is `no_std` with `alloc` by default. The SDK's default `runtime` feature brings a global
allocator (`dlmalloc`, which Rust's own `std` uses on wasm32) and a panic handler. The panic handler
stops the module at once, so the host reports `trap`.

A node that uses `std` gets both from `std` instead. Turn the feature off and drop the `no_std`
line:

```toml
hexlode-node-sdk = { git = "https://github.com/pixelactstudio/hexlode", default-features = false }
```

A node must not import anything. `std` on `wasm32-unknown-unknown` imports nothing, but a crate that
calls into JavaScript through `wasm-bindgen`, or a WASI target, makes a module every host refuses.

## The limits

| Limit                                       | Value                                                     | When it fails              |
| ------------------------------------------- | --------------------------------------------------------- | -------------------------- |
| Module size                                 | 4 MB                                                      | `module_too_large`         |
| Memory maximum, which a module must declare | 512 MB                                                    | `out_of_memory`            |
| Memory, declared or grown                   | 512 MB                                                    | `out_of_memory`            |
| Manifest                                    | 16 KB                                                     | `bad_manifest`             |
| Settings                                    | 16 KB                                                     | `bad_settings`             |
| Image side                                  | 1 to 16,383 pixels                                        | `bad_output` for an output |
| Image size                                  | 400 MB of RGBA                                            | `bad_output` for an output |
| Time per call                               | 30 seconds in the browser, 30 billion operations natively | `timeout`                  |
| Time to read the manifest                   | 5 seconds in the browser, 5 billion operations natively   | `timeout`                  |

The settings, the input and the output share the module's 512 MB of memory, so a module runs out of
memory on images well below the 400 MB image limit. A node that changes the input `Image` in place
and returns it, as the examples do, needs the least.

## Publish it to the Hub

Upload the module with `POST /v1/hub/nodes` as `multipart/form-data` with one field, `module`:

```sh
curl https://<api host>/v1/hub/nodes \
  --header "Authorization: Bearer $HEXLODE_API_KEY" \
  --form "module=@target/wasm32-unknown-unknown/release/posterize_node.wasm;type=application/wasm"
```

Create an API key on the account page, or send a signed-in session cookie instead.

The API checks the module with the same rules as every host, runs its `hexlode_manifest`, and stores
the manifest the module reports. Do not send a manifest of your own: the upload is then refused.

| Answer                  | Meaning                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| 201                     | Stored. The body is the node, with its `sha256` and its manifest.                                  |
| 400 `INVALID_MODULE`    | The module failed a check; `error.details.code` names it, such as `has_imports` or `bad_manifest`. |
| 400 `VALIDATION_FAILED` | No `module` field, or a `manifest` field.                                                          |
| 401 `UNAUTHORIZED`      | No API key or session.                                                                             |
| 409 `NODE_EXISTS`       | Someone already uploaded these exact bytes.                                                        |
| 413 `PAYLOAD_TOO_LARGE` | The module is over 4 MB.                                                                           |

A node is addressed by the SHA-256 of its bytes, so a new version is a new upload. Pipelines use it
as node type `custom:<sha256>` and download it from `GET /v1/hub/nodes/{sha256}/module`. Every host
checks the downloaded bytes against that SHA-256 before it runs them.
