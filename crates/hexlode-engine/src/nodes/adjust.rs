//! Adjust: brightness, contrast, saturation and exposure.

use hexlode_format::catalogue::AdjustSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::tone::{adjust_tone, is_neutral};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Adjust node. Neutral settings pass items on untouched.
pub struct Adjust {
    settings: AdjustSettings,
}

impl Adjust {
    /// Adjust with its settings.
    pub fn new(settings: AdjustSettings) -> Self {
        Self { settings }
    }
}

impl Node for Adjust {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Adjust"));
        };
        let image = image_of(&item, "Adjust")?;
        if is_neutral(&self.settings) {
            return Ok(vec![NodeResult::out(item)]);
        }
        let pixels = pixels_of(image, context)?;
        let adjusted = adjust_tone(&pixels, &self.settings);
        Ok(vec![NodeResult::out(with_pixels(&item, image, adjusted))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    #[test]
    fn brightness_lifts_every_level() {
        let node = Adjust::new(AdjustSettings {
            brightness: 50.0,
            ..AdjustSettings::default()
        });
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 4, 2, 6), None)
                .unwrap(),
        );
        // The pixels change in place: the size stays and the orientation tag is kept.
        assert_eq!(
            (
                item.meta.width,
                item.meta.height,
                item.meta.orientation,
                item.meta.size
            ),
            (Some(4), Some(2), Some(6), None)
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([255, 64, 64, 255]));
        assert_eq!(pixels.pixel(3, 1), Some([64, 64, 255, 255]));
    }

    #[test]
    fn neutral_settings_pass_the_item_on() {
        let node = Adjust::new(AdjustSettings::default());
        let item = pixel_item("a.png", 4, 2, 1);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
