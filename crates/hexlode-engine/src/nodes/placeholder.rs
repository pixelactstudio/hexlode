//! Placeholder: a tiny preview for websites as JSON, either a small `WebP` data URI or a
//! Blurhash, with the image's displayed size and average colour.

use std::f64::consts::PI;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use hexlode_format::catalogue::PlaceholderSettings;
use hexlode_format::catalogue::output::{EncoderSettings, PlaceholderMethod, WebpSettings};
use hexlode_format::catalogue::size::ResizeMethod;
use serde::Serialize;

use super::resize::scale;
use crate::codec;
use crate::compose::{WHITE, flatten, hex_of};
use crate::error::NodeError;
use crate::file_item::{json_item, name_with_ending};
use crate::image::{image_of, pixels_of};
use crate::item::ImageMetadata;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

const LABEL: &str = "Placeholder";
/// Blurhash keeps only coarse shapes, so it is computed from a copy this small.
const BLURHASH_EDGE: u32 = 64;

/// The data URI image's encoder settings (`DATA_URI_ENCODE`).
fn data_uri_encoder() -> EncoderSettings {
    EncoderSettings::Webp(WebpSettings {
        quality: 50,
        lossless: false,
        effort: 4,
        near_lossless: 100,
        sharp_yuv: false,
    })
}

/// The JSON a placeholder is written as, keys in the browser's order.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaceholderJson<'a> {
    image: &'a str,
    width: u32,
    height: u32,
    colour: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_uri: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    blurhash: Option<String>,
}

/// The average colour of the visible pixels, weighted by how opaque they are (`averageColour`).
/// Large images are sampled at about 65,536 pixels.
pub(crate) fn average_colour(pixels: &Pixels) -> String {
    let count = pixels.data.len() / 4;
    let step = (count / 65_536).max(1);
    let mut sum = [0.0_f64; 3];
    let mut weight = 0.0_f64;
    for pixel in pixels.data.as_chunks::<4>().0.iter().step_by(step) {
        let alpha = f64::from(pixel[3]);
        for (total, channel) in sum.iter_mut().zip(pixel) {
            *total += f64::from(*channel) * alpha;
        }
        weight += alpha;
    }
    if weight <= 0.0 {
        return "#000000".to_owned();
    }
    hex_of(sum[0] / weight, sum[1] / weight, sum[2] / weight)
}

/// Scales pixels down so the longest edge is at most `edge`, never enlarging (`scaleDown`).
pub(crate) fn scale_down(pixels: &Pixels, edge: u32) -> Result<Pixels, NodeError> {
    let longest = pixels.width.max(pixels.height);
    if longest <= edge {
        return Ok(pixels.clone());
    }
    let factor = f64::from(edge) / f64::from(longest);
    let size = |side: u32| (f64::from(side) * factor).round().max(1.0) as u32;
    scale(
        pixels,
        size(pixels.width),
        size(pixels.height),
        ResizeMethod::Triangle,
    )
}

const DIGITS: &[u8; 83] =
    b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

fn base83(value: u64, length: u32, hash: &mut String) {
    for place in (0..length).rev() {
        let digit = (value / 83_u64.pow(place)) % 83;
        hash.push(char::from(DIGITS[usize::try_from(digit).unwrap_or(0)]));
    }
}

fn to_linear(value: u8) -> f64 {
    let v = f64::from(value) / 255.0;
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn to_stored(value: f64) -> u64 {
    let v = value.clamp(0.0, 1.0);
    let stored = if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    };
    (stored * 255.0).round() as u64
}

fn signed_power(value: f64, exponent: f64) -> f64 {
    value.signum() * value.abs().powf(exponent)
}

/// Encodes opaque pixels as a Blurhash with `across` by `down` components, each 1 to 9, as
/// specified at <https://blurha.sh> (`encodeBlurhash`).
pub(crate) fn encode_blurhash(pixels: &Pixels, across: u32, down: u32) -> String {
    let (width, height) = (pixels.width, pixels.height);
    // The browser keeps linear values in a `Float32Array`.
    let linear: Vec<[f64; 3]> = pixels
        .data
        .as_chunks::<4>()
        .0
        .iter()
        .map(|pixel| [0, 1, 2].map(|channel| f64::from(to_linear(pixel[channel]) as f32)))
        .collect();
    let mut factors: Vec<[f64; 3]> = Vec::new();
    for j in 0..down {
        for i in 0..across {
            let mut sum = [0.0_f64; 3];
            for y in 0..height {
                let vertical = (PI * f64::from(j) * f64::from(y) / f64::from(height)).cos();
                for x in 0..width {
                    let basis =
                        (PI * f64::from(i) * f64::from(x) / f64::from(width)).cos() * vertical;
                    let at = y as usize * width as usize + x as usize;
                    if let Some(value) = linear.get(at) {
                        for (total, channel) in sum.iter_mut().zip(value) {
                            *total += basis * channel;
                        }
                    }
                }
            }
            let normal = if i == 0 && j == 0 { 1.0 } else { 2.0 };
            let scale = normal / (f64::from(width) * f64::from(height));
            factors.push(sum.map(|value| value * scale));
        }
    }
    let mut hash = String::new();
    base83(
        u64::from(across.saturating_sub(1) + down.saturating_sub(1) * 9),
        1,
        &mut hash,
    );
    let Some((dc, ac)) = factors.split_first() else {
        return hash;
    };
    let mut maximum = 1.0;
    if ac.is_empty() {
        base83(0, 1, &mut hash);
    } else {
        let largest = ac
            .iter()
            .flatten()
            .map(|value| value.abs())
            .fold(f64::NEG_INFINITY, f64::max);
        let quantised = (largest * 166.0 - 0.5).floor().clamp(0.0, 82.0);
        maximum = (quantised + 1.0) / 166.0;
        base83(quantised as u64, 1, &mut hash);
    }
    base83(
        (to_stored(dc[0]) << 16) + (to_stored(dc[1]) << 8) + to_stored(dc[2]),
        4,
        &mut hash,
    );
    for factor in ac {
        let [red, green, blue] = factor.map(|value| {
            (signed_power(value / maximum, 0.5) * 9.0 + 9.5)
                .floor()
                .clamp(0.0, 18.0) as u64
        });
        base83(red * 19 * 19 + green * 19 + blue, 2, &mut hash);
    }
    hash
}

/// The Placeholder node.
pub struct Placeholder {
    settings: PlaceholderSettings,
}

impl Placeholder {
    /// Placeholder with its settings.
    pub fn new(settings: PlaceholderSettings) -> Self {
        Self { settings }
    }
}

impl Node for Placeholder {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let pixels = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let (width, height) = item.meta.display_size();
        let mut value = PlaceholderJson {
            image: &item.meta.name,
            width,
            height,
            colour: average_colour(&pixels),
            data_uri: None,
            blurhash: None,
        };
        match self.settings.method {
            PlaceholderMethod::DataUri => {
                let tiny = scale_down(&pixels, self.settings.size)?;
                let encoded = codec::encode(&tiny, &data_uri_encoder(), &ImageMetadata::default())?;
                value.data_uri = Some(format!(
                    "data:image/webp;base64,{}",
                    STANDARD.encode(encoded.bytes)
                ));
            }
            PlaceholderMethod::Blurhash => {
                let small = flatten(&scale_down(&pixels, BLURHASH_EDGE)?, WHITE);
                value.blurhash = Some(encode_blurhash(
                    &small,
                    self.settings.components_x.clamp(1, 9),
                    self.settings.components_y.clamp(1, 9),
                ));
            }
        }
        let name = name_with_ending(&item.meta.name, ".placeholder.json");
        let json = json_item(name, &value, item.meta.source.clone())?;
        Ok(vec![NodeResult::out(json)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::item::Payload;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::{alpha_item, pixel_item};

    fn node(method: PlaceholderMethod) -> Placeholder {
        Placeholder::new(PlaceholderSettings {
            method,
            size: 16,
            components_x: 4,
            components_y: 3,
        })
    }

    fn json(item: &crate::item::Item) -> serde_json::Value {
        let Payload::File(file) = &item.payload else {
            panic!("expected a file");
        };
        assert!(file.bytes.ends_with(b"}\n"));
        serde_json::from_slice(&file.bytes).unwrap()
    }

    #[test]
    fn blurhash_matches_the_reference_encoder() {
        // One component: the size digit, the maximum digit and the average colour, pure red.
        let flat = Pixels::new(4, 4, [255, 0, 0, 255].repeat(16)).unwrap();
        assert_eq!(encode_blurhash(&flat, 1, 1), "00TI:j");
        // The size and maximum digits, four for the average colour, then two per other component.
        let hash = encode_blurhash(&flat, 4, 3);
        assert_eq!(hash.len(), 6 + 2 * 11);
        assert!(hash.starts_with('L'), "{hash}");
        assert_eq!(&hash[2..6], "TI:j", "{hash}");
    }

    #[test]
    fn blurhash_placeholders_describe_the_displayed_image() {
        let (_, item) = only_output(
            Harness::new()
                .run(
                    &node(PlaceholderMethod::Blurhash),
                    pixel_item("trip/photo.png", 48, 32, 6),
                    None,
                )
                .unwrap(),
        );
        assert_eq!(item.meta.name, "trip/photo.placeholder.json");
        assert_eq!(item.meta.format, hexlode_format::ItemFormat::Json);
        let value = json(&item);
        assert_eq!(value["image"], "trip/photo.png");
        assert_eq!(
            (value["width"].as_u64(), value["height"].as_u64()),
            (Some(32), Some(48))
        );
        assert_eq!(value["colour"], "#800080");
        assert_eq!(value["blurhash"].as_str().unwrap().len(), 6 + 2 * 11);
        assert!(value.get("dataUri").is_none());
    }

    #[test]
    fn data_uri_placeholders_hold_a_small_webp() {
        let (_, item) = only_output(
            Harness::new()
                .run(&node(PlaceholderMethod::DataUri), alpha_item(), None)
                .unwrap(),
        );
        let value = json(&item);
        let uri = value["dataUri"].as_str().unwrap();
        let encoded = uri.strip_prefix("data:image/webp;base64,").unwrap();
        let bytes = STANDARD.decode(encoded).unwrap();
        let decoded = codec::decode(&bytes, &crate::limits::ItemLimits::default()).unwrap();
        assert_eq!((decoded.width, decoded.height), (4, 4));
        assert!(value.get("blurhash").is_none());
        // The transparent half does not count towards the colour.
        assert_eq!(value["colour"], "#800080");
    }

    #[test]
    fn transparent_images_average_to_black() {
        let clear = Pixels::new(2, 2, vec![0; 16]).unwrap();
        assert_eq!(average_colour(&clear), "#000000");
        let large = Pixels::new(512, 512, [0, 255, 0, 255].repeat(512 * 512)).unwrap();
        assert_eq!(average_colour(&large), "#00ff00");
        assert_eq!(scale_down(&large, 64).unwrap().width, 64);
        assert_eq!(scale_down(&clear, 64).unwrap().width, 2);
    }
}
