//! Rotate / Flip: rotates and flips, including automatic rotation from the orientation tag.

use hexlode_format::catalogue::RotateSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels, with_upright_pixels};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Flip;

/// The Rotate / Flip node.
pub struct Rotate {
    settings: RotateSettings,
}

impl Rotate {
    /// Rotate / Flip with its settings.
    pub fn new(settings: RotateSettings) -> Self {
        Self { settings }
    }
}

impl Node for Rotate {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Rotate / Flip"));
        };
        let image = image_of(&item, "Rotate / Flip")?;
        let settings = &self.settings;
        let orientation = item.meta.orientation();
        let apply_tag = settings.auto && orientation != 1;
        let nothing_to_do = !apply_tag
            && settings.rotate == 0
            && !settings.flip_horizontal
            && !settings.flip_vertical;
        if nothing_to_do {
            return Ok(vec![NodeResult::out(item)]);
        }
        let mut pixels = pixels_of(image, context)?.as_ref().clone();
        if apply_tag {
            pixels = pixels.apply_orientation(orientation);
        }
        pixels = pixels.rotate(settings.rotate);
        if settings.flip_horizontal {
            pixels = pixels.flip(Flip::Horizontal);
        }
        if settings.flip_vertical {
            pixels = pixels.flip(Flip::Vertical);
        }
        let result = if apply_tag {
            with_upright_pixels(&item, image, pixels)
        } else {
            with_pixels(&item, image, pixels)
        };
        Ok(vec![NodeResult::out(result)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn rotate(auto: bool, degrees: u32, flip_horizontal: bool) -> Rotate {
        Rotate::new(RotateSettings {
            auto,
            rotate: degrees,
            flip_horizontal,
            flip_vertical: false,
        })
    }

    fn run(node: &Rotate, orientation: u16) -> crate::item::Item {
        only_output(
            Harness::new()
                .run(node, pixel_item("a.png", 48, 32, orientation), None)
                .unwrap(),
        )
        .1
    }

    #[test]
    fn auto_orientation_turns_images_upright() {
        let item = run(&rotate(true, 0, false), 6);
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(32), Some(48), Some(1))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(16, 4).unwrap(), [255, 0, 0, 255]);
    }

    #[test]
    fn turns_and_flips_follow_the_tag() {
        let item = run(&rotate(false, 90, true), 6);
        // Without auto, the tag stays and the stored pixels turn.
        assert_eq!(item.meta.orientation, Some(6));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!((pixels.width, pixels.height), (32, 48));
        // Turned clockwise the red half is on top; the flip keeps it there.
        assert_eq!(pixels.pixel(0, 0).unwrap(), [255, 0, 0, 255]);
        assert_eq!(pixels.pixel(0, 47).unwrap(), [0, 0, 255, 255]);
    }

    #[test]
    fn nothing_to_do_passes_the_item_on() {
        let item = pixel_item("a.png", 48, 32, 1);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(
            Harness::new()
                .run(&rotate(true, 0, false), item, None)
                .unwrap(),
        );
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
