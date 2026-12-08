//! Crop: crops to an aspect ratio, from the centre or a chosen position. Turns images upright
//! first.

use hexlode_format::catalogue::AspectSettings;

use super::resize::CropArea;
use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The largest area with the settings' aspect ratio, placed at its position (`planCrop`).
pub fn plan_crop(settings: &AspectSettings, width: u32, height: u32) -> CropArea {
    let ratio = settings.ratio();
    let rounded = |value: f64| value.round().clamp(0.0, f64::from(u32::MAX)) as u32;
    let crop_width = rounded(f64::from(height) * ratio).min(width).max(1);
    let crop_height = rounded(f64::from(crop_width) / ratio).min(height).max(1);
    let (x, y) = settings.position.place(
        width.saturating_sub(crop_width),
        height.saturating_sub(crop_height),
    );
    CropArea {
        x,
        y,
        width: crop_width,
        height: crop_height,
    }
}

/// The Crop node.
pub struct Crop {
    settings: AspectSettings,
}

impl Crop {
    /// Crop with its settings.
    pub fn new(settings: AspectSettings) -> Self {
        Self { settings }
    }
}

impl Node for Crop {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Crop"));
        };
        let image = image_of(&item, "Crop")?;
        let orientation = item.meta.orientation();
        let upright = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(orientation);
        let area = plan_crop(&self.settings, upright.width, upright.height);
        let unchanged =
            orientation == 1 && area.width == upright.width && area.height == upright.height;
        if unchanged {
            return Ok(vec![NodeResult::out(item)]);
        }
        let cropped = upright.crop(area.x, area.y, area.width, area.height);
        Ok(vec![NodeResult::out(with_upright_pixels(
            &item, image, cropped,
        ))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use hexlode_format::catalogue::size::{Aspect, Position};

    fn settings(aspect: Aspect, position: Position) -> AspectSettings {
        AspectSettings {
            aspect,
            custom_width: 3.0,
            custom_height: 1.0,
            position,
        }
    }

    #[test]
    fn plans_the_largest_area() {
        let square = plan_crop(&settings(Aspect::Square, Position::Center), 48, 32);
        assert_eq!(
            (square.x, square.y, square.width, square.height),
            (8, 0, 32, 32)
        );
        let left = plan_crop(&settings(Aspect::Square, Position::Left), 48, 32);
        assert_eq!(left.x, 0);
        let right = plan_crop(&settings(Aspect::Square, Position::BottomRight), 48, 32);
        assert_eq!((right.x, right.y), (16, 0));
        let wide = plan_crop(&settings(Aspect::Custom, Position::Top), 48, 32);
        assert_eq!((wide.x, wide.y, wide.width, wide.height), (0, 0, 48, 16));
    }

    #[test]
    fn crops_upright_pixels_and_resets_the_orientation() {
        let node = Crop::new(settings(Aspect::Square, Position::Center));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 48, 32, 6), None)
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(32), Some(32), Some(1))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        // Turned a quarter clockwise, the red left half is on top.
        assert_eq!(pixels.pixel(16, 4).unwrap(), [255, 0, 0, 255]);
        assert_eq!(pixels.pixel(16, 28).unwrap(), [0, 0, 255, 255]);
    }

    #[test]
    fn upright_images_of_the_right_shape_pass_on() {
        let node = Crop::new(settings(Aspect::Square, Position::Center));
        let item = pixel_item("a.png", 16, 16, 1);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
