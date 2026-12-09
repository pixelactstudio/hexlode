//! Pixel-art upscale: enlarges pixel art 2x to 4x with sharp edges.

use hexlode_format::catalogue::PixelArtSettings;
use hexlode_format::catalogue::size::MAX_RESIZE_DIMENSION;

use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::checked_size;
use crate::imaging::shape::scale_pixel_art;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// A number with thousands separators, as `toLocaleString('en')` writes it.
fn grouped(value: u64) -> String {
    let digits = value.to_string();
    let mut text = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            text.push(',');
        }
        text.push(digit);
    }
    text
}

/// The Pixel-art upscale node.
pub struct PixelArt {
    settings: PixelArtSettings,
}

impl PixelArt {
    /// Pixel-art upscale with its settings.
    pub fn new(settings: PixelArtSettings) -> Self {
        Self { settings }
    }
}

impl Node for PixelArt {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Pixel-art upscale"));
        };
        let image = image_of(&item, "Pixel-art upscale")?;
        let scale = self.settings.scale;
        let longest = u64::from(
            item.meta
                .width
                .unwrap_or(0)
                .max(item.meta.height.unwrap_or(0)),
        ) * u64::from(scale);
        if longest > u64::from(MAX_RESIZE_DIMENSION) {
            return Err(NodeError::new(
                codes::INVALID_DIMENSIONS,
                format!(
                    "Enlarged {scale}x, this image would be {} pixels long. The limit is {}.",
                    grouped(longest),
                    grouped(u64::from(MAX_RESIZE_DIMENSION)),
                ),
            ));
        }
        let pixels = pixels_of(image, context)?;
        // The area can still pass the memory limit when both sides are long.
        checked_size(
            context.limits(),
            u64::from(pixels.width) * u64::from(scale),
            u64::from(pixels.height) * u64::from(scale),
        )?;
        let scaled = scale_pixel_art(&pixels, scale, self.settings.method);
        Ok(vec![NodeResult::out(with_pixels(&item, image, scaled))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use hexlode_format::catalogue::size::PixelArtMethod;

    fn node(scale: u32, method: PixelArtMethod) -> PixelArt {
        PixelArt::new(PixelArtSettings { scale, method })
    }

    #[test]
    fn enlarges_into_blocks() {
        let (_, item) = only_output(
            Harness::new()
                .run(
                    &node(3, PixelArtMethod::Nearest),
                    pixel_item("a.png", 4, 2, 6),
                    None,
                )
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(12), Some(6), Some(6))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(5, 5), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(6, 0), Some([0, 0, 255, 255]));
    }

    #[test]
    fn smooth_keeps_source_colours() {
        let (_, item) = only_output(
            Harness::new()
                .run(
                    &node(4, PixelArtMethod::Smooth),
                    pixel_item("a.png", 4, 2, 1),
                    None,
                )
                .unwrap(),
        );
        assert_eq!((item.meta.width, item.meta.height), (Some(16), Some(8)));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        let red_or_blue = pixels
            .data
            .as_chunks::<4>()
            .0
            .iter()
            .all(|&pixel| pixel == [255, 0, 0, 255] || pixel == [0, 0, 255, 255]);
        assert!(red_or_blue);
    }

    #[test]
    fn results_past_the_limit_fail_with_the_browser_message() {
        let error = Harness::new()
            .run(
                &node(2, PixelArtMethod::Nearest),
                pixel_item("a.png", 9_000, 1, 1),
                None,
            )
            .unwrap_err();
        assert_eq!(error.code, codes::INVALID_DIMENSIONS);
        assert_eq!(
            error.message,
            "Enlarged 2x, this image would be 18,000 pixels long. The limit is 16,383."
        );
    }

    #[test]
    fn numbers_are_grouped_in_thousands() {
        assert_eq!(grouped(7), "7");
        assert_eq!(grouped(1_000), "1,000");
        assert_eq!(grouped(1_234_567), "1,234,567");
    }
}
