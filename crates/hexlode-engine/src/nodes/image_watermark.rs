//! Image watermark: places a logo kept in the pipeline file over the upright image, with
//! position, scale and opacity.
//!
//! The logo is scaled with `fast_image_resize`'s Lanczos3 filter where the browser uses
//! jSquash's, so edges inside a scaled logo can differ from the browser's by a few levels.
//! Placement, opacity and blending match exactly.

use std::sync::{Arc, OnceLock};

use base64::Engine as _;
use base64::alphabet;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use hexlode_format::catalogue::ImageWatermarkSettings;
use hexlode_format::catalogue::overlay::Logo;
use hexlode_format::catalogue::size::ResizeMethod;

use super::resize::scale;
use crate::codec;
use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::imaging::checked_size;
use crate::imaging::colour::js_round;
use crate::imaging::compose::draw_over;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

/// Warning code: no logo is chosen, so items pass through.
pub const NO_LOGO: &str = "no_logo";

/// Base64 as `atob` reads it: padding optional and stray trailing bits allowed.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

/// Decodes the logo kept in the settings (`logoPixels`).
fn decode_logo(logo: &Logo, context: &NodeContext<'_>) -> Result<Arc<Pixels>, NodeError> {
    let text: String = logo
        .data
        .chars()
        .filter(|character| !character.is_ascii_whitespace())
        .collect();
    let bytes = BASE64
        .decode(text.as_bytes())
        .map_err(|_| NodeError::new(codes::DAMAGED, "The watermark logo is not valid base64."))?;
    codec::decode(&bytes, context.limits()).map(Arc::new)
}

/// The Image watermark node. Without a logo it warns and passes items on; at no opacity it
/// passes them on silently.
pub struct ImageWatermark {
    settings: ImageWatermarkSettings,
    /// The logo, decoded once for every item.
    logo: OnceLock<Result<Arc<Pixels>, NodeError>>,
}

impl ImageWatermark {
    /// Image watermark with its settings.
    pub fn new(settings: ImageWatermarkSettings) -> Self {
        Self {
            settings,
            logo: OnceLock::new(),
        }
    }
}

impl Node for ImageWatermark {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Image watermark"));
        };
        let image = image_of(&item, "Image watermark")?;
        let settings = &self.settings;
        let Some(logo) = &settings.logo else {
            context.warn(
                NO_LOGO,
                "No logo is chosen, so images pass through unchanged.",
            );
            return Ok(vec![NodeResult::out(item)]);
        };
        if settings.opacity == 0.0 {
            return Ok(vec![NodeResult::out(item)]);
        }
        // Positions follow the image as it is shown, so turned photos are made upright first.
        let mut base = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let logo = self
            .logo
            .get_or_init(|| decode_logo(logo, context))
            .clone()?;
        let (image_width, image_height) = (f64::from(base.width), f64::from(base.height));
        // The scale is at most 100%, so the width is at most the image's.
        let width = js_round((settings.scale / 100.0) * image_width).max(1.0);
        let height = js_round((width * f64::from(logo.height)) / f64::from(logo.width)).max(1.0);
        let (width, height) = checked_size(context.limits(), width as u64, height as u64)?;
        let scaled = if width == logo.width && height == logo.height {
            logo
        } else {
            Arc::new(scale(&logo, width, height, ResizeMethod::Lanczos3)?)
        };
        let margin = js_round((settings.margin / 100.0) * image_width.min(image_height)) as i64;
        let spare =
            |side: u32, used: u32| (i64::from(side) - i64::from(used) - margin * 2).max(0) as u32;
        let (x, y) = settings
            .position
            .place(spare(base.width, width), spare(base.height, height));
        draw_over(
            &mut base,
            &scaled,
            i64::from(x) + margin,
            i64::from(y) + margin,
            settings.opacity / 100.0,
        );
        Ok(vec![NodeResult::out(with_upright_pixels(
            &item, image, base,
        ))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use base64::Engine as _;
    use hexlode_format::catalogue::size::Position;

    /// A 2 by 1 PNG logo, white on the left and clear on the right, in base64.
    fn logo() -> Logo {
        let pixels = [255, 255, 255, 255, 0, 0, 0, 0];
        let image = hexlode_codecs::Image {
            width: 2,
            height: 1,
            pixels: pixels.to_vec(),
        };
        let mut options = hexlode_codecs::EncodeOptions::new(hexlode_codecs::Format::Png);
        options.lossless = true;
        let bytes = hexlode_codecs::encode(&image, &options).unwrap();
        Logo {
            name: "logo.png".to_owned(),
            data: BASE64.encode(bytes),
            width: 2,
            height: 1,
        }
    }

    fn settings(logo: Option<Logo>, scale: f64, opacity: f64) -> ImageWatermarkSettings {
        ImageWatermarkSettings {
            logo,
            position: Position::TopLeft,
            scale,
            opacity,
            margin: 0.0,
        }
    }

    #[test]
    fn the_logo_is_drawn_upright_at_its_position() {
        // The image is 4 by 2 upright; 50% of 4 is 2, the logo's own width, so it is not scaled.
        let node = ImageWatermark::new(settings(Some(logo()), 50.0, 100.0));
        let harness = Harness::new();
        let (_, item) = only_output(
            harness
                .run(&node, pixel_item("a.png", 4, 2, 1), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([255, 255, 255, 255]));
        assert_eq!(pixels.pixel(1, 0), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(0, 1), Some([255, 0, 0, 255]));
        assert!(harness.warnings().is_empty());
    }

    #[test]
    fn opacity_blends_the_logo() {
        let node = ImageWatermark::new(settings(Some(logo()), 50.0, 50.0));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 4, 2, 1), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        // White at half opacity over red: 255, 127.5 and 127.5, rounded to even.
        assert_eq!(pixels.pixel(0, 0), Some([255, 128, 128, 255]));
    }

    #[test]
    fn margins_and_positions_follow_the_browser() {
        let mut bottom_right = settings(Some(logo()), 25.0, 100.0);
        bottom_right.position = Position::BottomRight;
        bottom_right.margin = 25.0;
        // 8 by 8 upright: the logo is 2 by 1, the margin 2, so it sits at (4, 5).
        let node = ImageWatermark::new(bottom_right);
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 8, 8, 1), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(4, 5), Some([255, 255, 255, 255]));
        assert_eq!(pixels.pixel(5, 5), Some([0, 0, 255, 255]));
    }

    #[test]
    fn no_logo_warns_and_passes_on() {
        let node = ImageWatermark::new(settings(None, 20.0, 80.0));
        let harness = Harness::new();
        let item = pixel_item("a.png", 4, 2, 6);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(harness.run(&node, item, None).unwrap());
        assert!(Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
        assert_eq!(harness.warnings(), [NO_LOGO]);
    }

    #[test]
    fn a_damaged_logo_fails_the_item() {
        let mut damaged = logo();
        damaged.data = "not base64!".to_owned();
        let node = ImageWatermark::new(settings(Some(damaged), 20.0, 80.0));
        let error = Harness::new()
            .run(&node, pixel_item("a.png", 4, 2, 1), None)
            .unwrap_err();
        assert_eq!(error.code, codes::DAMAGED);
    }
}
