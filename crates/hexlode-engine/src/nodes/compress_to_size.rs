//! Compress to size: the highest quality whose file fits a target size, found by a binary search
//! over the quality range.

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::CompressToSizeSettings;
use hexlode_format::catalogue::output::{CompressFormat, EncoderSettings};

use crate::captured::Captured;
use crate::error::{NodeError, codes};
use crate::image::{encode_image, image_of, pixels_of, warn_kept_format};
use crate::item::Item;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The search takes this many steps (`COMPRESS_SEARCH_STEPS`).
pub const SEARCH_STEPS: u32 = 7;
/// The lowest quality tried (`COMPRESS_MIN_QUALITY`).
pub const MIN_QUALITY: u32 = 1;
/// The highest quality tried (`COMPRESS_MAX_QUALITY`).
pub const MAX_QUALITY: u32 = 95;
/// Warning code: even the lowest quality is larger than the target.
pub const TARGET_NOT_REACHED: &str = "target_not_reached";

const LABEL: &str = "Compress to size";

/// The Compress to size node.
pub struct CompressToSize {
    settings: CompressToSizeSettings,
}

impl CompressToSize {
    /// Compress to size with its settings.
    pub fn new(settings: CompressToSizeSettings) -> Self {
        Self { settings }
    }
}

/// One encode at one quality, with the warnings it raised.
struct Attempt {
    quality: u32,
    item: Item,
    warnings: Captured,
    size: u64,
}

/// The lossy format an image is compressed in when it keeps its own: HEIC becomes JPEG
/// (`sizedFormat`).
fn sized_format(format: ItemFormat) -> ItemFormat {
    if format == ItemFormat::Heic {
        ItemFormat::Jpeg
    } else {
        format
    }
}

/// The qualities the search tries, in order, given whether each fits (`run`'s loop). Returns the
/// best quality that fit, if any.
fn search(mut fits: impl FnMut(u32) -> Result<bool, NodeError>) -> Result<Option<u32>, NodeError> {
    let (mut low, mut high) = (MIN_QUALITY, MAX_QUALITY);
    let mut best = None;
    let mut step = 0;
    while step < SEARCH_STEPS && low <= high {
        // `Math.round((low + high) / 2)`: halves round up.
        let quality = (low + high).div_ceil(2);
        if fits(quality)? {
            best = Some(quality);
            low = quality + 1;
        } else if quality == 0 {
            break;
        } else {
            high = quality - 1;
        }
        step += 1;
    }
    Ok(best)
}

impl Node for CompressToSize {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let own = item.meta.format;
        let original = self.settings.format == CompressFormat::Original;
        let format = if original {
            sized_format(own)
        } else {
            ItemFormat::parse(self.settings.format.as_str()).unwrap_or(own)
        };
        if original && format != own {
            warn_kept_format(context, format);
        }
        let target = self.settings.target_kilobytes * 1024.0;
        pixels_of(image, context)?;

        // Each quality is encoded once; its warnings are kept and reported only for the result.
        let mut attempts: Vec<Attempt> = Vec::new();
        let mut attempt = |quality: u32| -> Result<u64, NodeError> {
            if let Some(known) = attempts.iter().find(|known| known.quality == quality) {
                return Ok(known.size);
            }
            let settings = EncoderSettings::with_quality(format, quality).ok_or_else(|| {
                NodeError::new(
                    codes::UNSUPPORTED_FORMAT,
                    format!("Hexlode cannot write {}.", format.label()),
                )
            })?;
            let warnings = Captured::default();
            let encoded = warnings.run(context, |inner| {
                encode_image(&item, image, &settings, inner)
            })?;
            let size = encoded.meta.size.unwrap_or(u64::MAX);
            attempts.push(Attempt {
                quality,
                item: encoded,
                warnings,
                size,
            });
            Ok(size)
        };
        let found = search(|quality| Ok((attempt(quality)? as f64) <= target))?;
        let best = if let Some(quality) = found {
            quality
        } else {
            attempt(MIN_QUALITY)?;
            let smallest = attempts
                .iter()
                .reduce(|smallest, next| {
                    if next.size < smallest.size {
                        next
                    } else {
                        smallest
                    }
                })
                .ok_or_else(|| NodeError::new(codes::CODEC_FAILED, "Nothing was encoded."))?;
            if (smallest.size as f64) > target {
                context.warn(
                    TARGET_NOT_REACHED,
                    format!(
                        "{} could not be made smaller than {} KB.",
                        item.meta.name,
                        smallest.size.div_ceil(1024)
                    ),
                );
            }
            smallest.quality
        };
        let position = attempts
            .iter()
            .position(|known| known.quality == best)
            .ok_or_else(|| NodeError::new(codes::CODEC_FAILED, "Nothing was encoded."))?;
        let chosen = attempts.swap_remove(position);
        chosen.warnings.report(context);
        Ok(vec![NodeResult::out(chosen.item)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codec;
    use crate::limits::ItemLimits;
    use crate::node::testing::{Harness, only_output};
    use crate::pixels::Pixels;
    use crate::source::tests::pixel_item;

    /// Noisy pixels, which compress poorly, so quality changes the size a lot.
    fn noisy_item(width: u32, height: u32) -> Item {
        let mut item = pixel_item("noise.png", width, height, 1);
        let mut state = 0x1234_5678_u32;
        let data = (0..width * height * 4)
            .map(|index| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                if index % 4 == 3 {
                    255
                } else {
                    (state >> 24) as u8
                }
            })
            .collect();
        let pixels = Pixels::new(width, height, data).unwrap();
        if let crate::item::Payload::Image(image) = &mut item.payload {
            let cell = std::sync::OnceLock::new();
            let _ = cell.set(std::sync::Arc::new(pixels));
            image.pixels = std::sync::Arc::new(cell);
        }
        item
    }

    fn node(kilobytes: f64, format: CompressFormat) -> CompressToSize {
        CompressToSize::new(CompressToSizeSettings {
            target_kilobytes: kilobytes,
            format,
        })
    }

    #[test]
    fn the_search_matches_the_browser() {
        let mut tried = Vec::new();
        let best = search(|quality| {
            tried.push(quality);
            Ok(quality <= 60)
        })
        .unwrap();
        assert_eq!(tried, [48, 72, 60, 66, 63, 62, 61]);
        assert_eq!(best, Some(60));
        let mut none = Vec::new();
        assert_eq!(
            search(|quality| {
                none.push(quality);
                Ok(false)
            })
            .unwrap(),
            None
        );
        assert_eq!(none, [48, 24, 12, 6, 3, 2, 1]);
    }

    #[test]
    fn results_fit_under_the_target() {
        let harness = Harness::new();
        let target = 6.0;
        let (_, item) = only_output(
            harness
                .run(
                    &node(target, CompressFormat::Jpeg),
                    noisy_item(64, 64),
                    None,
                )
                .unwrap(),
        );
        assert_eq!(item.meta.format, ItemFormat::Jpeg);
        assert_eq!(item.meta.name, "noise.jpg");
        let bytes = item.image().unwrap().encoded.clone().unwrap();
        assert!(
            (bytes.len() as f64) <= target * 1024.0,
            "{} bytes",
            bytes.len()
        );
        assert_eq!(item.meta.size, Some(bytes.len() as u64));
        let decoded = codec::decode(&bytes, &ItemLimits::default()).unwrap();
        assert_eq!((decoded.width, decoded.height), (64, 64));
        assert_eq!(harness.warnings(), [] as [String; 0]);
    }

    #[test]
    fn unreachable_targets_keep_the_smallest_and_warn() {
        let harness = Harness::new();
        let (_, item) = only_output(
            harness
                .run(&node(0.05, CompressFormat::Jpeg), noisy_item(64, 64), None)
                .unwrap(),
        );
        assert!(item.meta.size.unwrap() > 51);
        assert_eq!(harness.warnings(), [TARGET_NOT_REACHED]);
    }
}
