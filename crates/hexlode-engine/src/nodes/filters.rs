//! Filters: grayscale, sepia, duotone or invert, mixed with the original by strength.

use hexlode_format::catalogue::FiltersSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::colour::rgba_of;
use crate::imaging::tone::apply_filter;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Filters node. A strength of 0 passes items on untouched.
pub struct Filters {
    settings: FiltersSettings,
}

impl Filters {
    /// Filters with its settings.
    pub fn new(settings: FiltersSettings) -> Self {
        Self { settings }
    }
}

impl Node for Filters {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Filters"));
        };
        let image = image_of(&item, "Filters")?;
        let settings = &self.settings;
        if settings.strength == 0.0 {
            return Ok(vec![NodeResult::out(item)]);
        }
        let pixels = pixels_of(image, context)?;
        let filtered = apply_filter(
            &pixels,
            settings.filter,
            settings.strength,
            rgba_of(&settings.shadows)?,
            rgba_of(&settings.highlights)?,
        );
        Ok(vec![NodeResult::out(with_pixels(&item, image, filtered))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use hexlode_format::catalogue::colour::FilterLook;

    fn run(filter: FilterLook, strength: f64) -> crate::item::Item {
        let node = Filters::new(FiltersSettings {
            filter,
            strength,
            ..FiltersSettings::default()
        });
        only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 4, 2, 1), None)
                .unwrap(),
        )
        .1
    }

    #[test]
    fn grayscale_keeps_the_luma() {
        let pixels = run(FilterLook::Grayscale, 100.0)
            .image()
            .unwrap()
            .pixels
            .get()
            .unwrap()
            .clone();
        // Red: 0.2126 * 255 = 54.2. Blue: 0.0722 * 255 = 18.4.
        assert_eq!(pixels.pixel(0, 0), Some([54, 54, 54, 255]));
        assert_eq!(pixels.pixel(3, 0), Some([18, 18, 18, 255]));
    }

    #[test]
    fn duotone_maps_luma_between_the_colours() {
        let pixels = run(FilterLook::Duotone, 100.0)
            .image()
            .unwrap()
            .pixels
            .get()
            .unwrap()
            .clone();
        // Red has luma 54.2, t = 0.2126, between #1e1b4b and #fbbf24:
        // 30 + 221 t = 77.0, 27 + 164 t = 61.9, 75 - 39 t = 66.7.
        assert_eq!(pixels.pixel(0, 0), Some([77, 62, 67, 255]));
    }

    #[test]
    fn no_strength_passes_the_item_on() {
        let item = run(FilterLook::Invert, 0.0);
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([255, 0, 0, 255]));
    }
}
