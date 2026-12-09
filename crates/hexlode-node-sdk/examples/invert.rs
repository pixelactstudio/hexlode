//! Inverts red, green and blue, and keeps alpha.
//!
//! cargo build -p hexlode-node-sdk --example invert --target wasm32-unknown-unknown --release

#![cfg_attr(target_arch = "wasm32", no_std)]

use hexlode_node_sdk::{Image, hexlode_node, parse_settings};
use serde::Deserialize;

const MANIFEST: &str = r#"{"name":"Invert","version":"1.0.0","description":"Inverts red, green and blue, and keeps alpha.","settings":{"type":"object","properties":{}}}"#;

/// Invert takes no settings, and refuses any it does not know.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {}

fn process(settings: &[u8], mut image: Image) -> Result<Image, i32> {
    let Settings {} = parse_settings(settings)?;
    for pixel in image.pixels_mut() {
        for channel in &mut pixel[..3] {
            *channel = 255 - *channel;
        }
    }
    Ok(image)
}

hexlode_node!(manifest = MANIFEST, process = process);
