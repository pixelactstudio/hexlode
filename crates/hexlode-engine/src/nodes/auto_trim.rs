//! Auto-trim: removes plain-colour or transparent borders. Works on the stored pixels, so the
//! orientation tag is kept.

use hexlode_format::catalogue::AutoTrimSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::shape::{pad_area, trim_bounds};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Auto-trim node. Images that are all border, or have none, pass on untouched.
pub struct AutoTrim {
    settings: AutoTrimSettings,
}

impl AutoTrim {
    /// Auto-trim with its settings.
    pub fn new(settings: AutoTrimSettings) -> Self {
        Self { settings }
    }
}

impl Node for AutoTrim {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Auto-trim"));
        };
        let image = image_of(&item, "Auto-trim")?;
        let pixels = pixels_of(image, context)?;
        let Some(bounds) = trim_bounds(&pixels, self.settings.tolerance) else {
            return Ok(vec![NodeResult::out(item)]);
        };
        let area = pad_area(bounds, self.settings.padding, pixels.width, pixels.height);
        if area.width == pixels.width && area.height == pixels.height {
            return Ok(vec![NodeResult::out(item)]);
        }
        let trimmed = pixels.crop(area.x, area.y, area.width, area.height);
        Ok(vec![NodeResult::out(with_pixels(&item, image, trimmed))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::item::Item;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    /// A 6 by 4 white image with a black 2 by 1 mark at (2, 1).
    fn marked() -> Item {
        let mut pixels = crate::imaging::compose::canvas(6, 4, [255, 255, 255, 255]).unwrap();
        for x in 2..4 {
            let at = (6 + x) * 4;
            pixels.data[at..at + 3].copy_from_slice(&[0, 0, 0]);
        }
        let item = pixel_item("a.png", 6, 4, 1);
        let image = item.image().unwrap().clone();
        crate::image::with_pixels(&item, &image, pixels)
    }

    fn trim(tolerance: f64, padding: u32, item: Item) -> Item {
        let node = AutoTrim::new(AutoTrimSettings { tolerance, padding });
        only_output(Harness::new().run(&node, item, None).unwrap()).1
    }

    #[test]
    fn trims_the_border_with_padding() {
        let item = trim(10.0, 0, marked());
        assert_eq!((item.meta.width, item.meta.height), (Some(2), Some(1)));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([0, 0, 0, 255]));
        let padded = trim(10.0, 1, marked());
        assert_eq!((padded.meta.width, padded.meta.height), (Some(4), Some(3)));
    }

    #[test]
    fn the_corner_colour_is_border_even_across_half_the_image() {
        // Red and blue halves: the top-left corner is red, so the red half goes.
        let item = trim(10.0, 0, pixel_item("a.png", 4, 2, 1));
        assert_eq!((item.meta.width, item.meta.height), (Some(2), Some(2)));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([0, 0, 255, 255]));
    }

    #[test]
    fn untrimmed_images_pass_on() {
        // Padding reaches every edge.
        let item = marked();
        let cell = item.image().unwrap().pixels.clone();
        let padded = trim(10.0, 5, item);
        assert!(std::sync::Arc::ptr_eq(
            &cell,
            &padded.image().unwrap().pixels
        ));
        // An image that is all border.
        let mut plain = pixel_item("a.png", 4, 2, 1);
        let image = plain.image().unwrap().clone();
        let white = crate::imaging::compose::canvas(4, 2, [255, 255, 255, 255]).unwrap();
        plain = crate::image::with_pixels(&plain, &image, white);
        let cell = plain.image().unwrap().pixels.clone();
        let same = trim(0.0, 0, plain);
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
