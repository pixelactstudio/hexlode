//! Background: replaces transparency with a colour.

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::BackgroundSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::colour::rgba_of;
use crate::imaging::compose::flatten;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Background node. JPEG images, and images without transparency, pass on untouched.
pub struct Background {
    settings: BackgroundSettings,
}

impl Background {
    /// Background with its settings.
    pub fn new(settings: BackgroundSettings) -> Self {
        Self { settings }
    }
}

impl Node for Background {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Background"));
        };
        let image = image_of(&item, "Background")?;
        // JPEG has no transparency to replace.
        if item.meta.format == ItemFormat::Jpeg {
            return Ok(vec![NodeResult::out(item)]);
        }
        let pixels = pixels_of(image, context)?;
        if !pixels.has_transparency() {
            return Ok(vec![NodeResult::out(item)]);
        }
        let flat = flatten(&pixels, rgba_of(&self.settings.colour)?)?;
        Ok(vec![NodeResult::out(with_pixels(&item, image, flat))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::{alpha_item, png_item};

    fn background(colour: &str) -> Background {
        Background::new(BackgroundSettings {
            colour: colour.to_owned(),
        })
    }

    #[test]
    fn transparency_takes_the_colour() {
        let (_, item) = only_output(
            Harness::new()
                .run(&background("#00ff00"), alpha_item(), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        // The top half was clear; the bottom half keeps its colours.
        assert_eq!(pixels.pixel(0, 0), Some([0, 255, 0, 255]));
        assert_eq!(pixels.pixel(0, 3), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(3, 3), Some([0, 0, 255, 255]));
        assert!(!pixels.has_transparency());
    }

    #[test]
    fn opaque_images_pass_on() {
        let item = png_item();
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(
            Harness::new()
                .run(&background("#ffffff"), item, None)
                .unwrap(),
        );
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
