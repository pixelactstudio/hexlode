//! Reduces each of red, green and blue to a number of evenly spaced levels, and keeps alpha.
//!
//! cargo build -p hexlode-node-sdk --example posterize --target wasm32-unknown-unknown --release

#![cfg_attr(target_arch = "wasm32", no_std)]

use hexlode_node_sdk::{Image, codes, hexlode_node, parse_settings};
use serde::Deserialize;

const MANIFEST: &str = r#"{"name":"Posterize","version":"1.0.0","description":"Reduces each colour channel to a number of evenly spaced levels.","settings":{"type":"object","properties":{"levels":{"type":"integer","title":"Levels","minimum":2,"maximum":16,"default":4}}}}"#;

const MIN_LEVELS: u8 = 2;
const MAX_LEVELS: u8 = 16;
const DEFAULT_LEVELS: u8 = 4;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    #[serde(default = "default_levels")]
    levels: u8,
}

fn default_levels() -> u8 {
    DEFAULT_LEVELS
}

fn process(settings: &[u8], mut image: Image) -> Result<Image, i32> {
    let Settings { levels } = parse_settings(settings)?;
    if !(MIN_LEVELS..=MAX_LEVELS).contains(&levels) {
        return Err(codes::BAD_SETTINGS);
    }
    // Each channel moves to the nearest of `levels` values spread from 0 to 255.
    let steps = u16::from(levels - 1);
    let mut table = [0_u8; 256];
    for (value, mapped) in (0_u16..).zip(table.iter_mut()) {
        let step = (value * steps + 127) / 255;
        *mapped = u8::try_from(step * 255 / steps).unwrap_or(u8::MAX);
    }
    for pixel in image.pixels_mut() {
        for channel in &mut pixel[..3] {
            *channel = table[usize::from(*channel)];
        }
    }
    Ok(image)
}

hexlode_node!(manifest = MANIFEST, process = process);
