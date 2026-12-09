//! Border / Rounded corners: adds a frame or rounds the corners. Works on the stored pixels and
//! measures in stored width and height, as the browser does.

use hexlode_format::catalogue::BorderSettings;
use hexlode_format::catalogue::overlay::{BorderUnit, CornerFill};

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels};
use crate::imaging::checked_size;
use crate::imaging::colour::{js_round, rgba_of};
use crate::imaging::compose::{canvas, draw_over, round_corners};
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// Border width and corner radius in pixels for an image of this size (`borderPixels`).
fn border_pixels(settings: &BorderSettings, meta: &ItemMeta) -> (u64, f64) {
    let shorter = f64::from(meta.width.unwrap_or(0).min(meta.height.unwrap_or(0)));
    let to_pixels = |value: f64| match settings.unit {
        BorderUnit::Pixels => value,
        BorderUnit::Percent => (value / 100.0) * shorter,
    };
    // Both settings are at most 1000, so the border fits easily.
    let border = js_round(to_pixels(settings.border)).max(0.0) as u64;
    (border, to_pixels(settings.radius))
}

/// The Border / Rounded corners node. No border and no radius pass items on untouched.
pub struct Border {
    settings: BorderSettings,
}

impl Border {
    /// Border / Rounded corners with its settings.
    pub fn new(settings: BorderSettings) -> Self {
        Self { settings }
    }
}

impl Node for Border {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Border / Rounded corners"));
        };
        let image = image_of(&item, "Border / Rounded corners")?;
        let settings = &self.settings;
        let (border, radius) = border_pixels(settings, &item.meta);
        if border == 0 && radius <= 0.0 {
            return Ok(vec![NodeResult::out(item)]);
        }
        let stored = pixels_of(image, context)?;
        let mut pixels = stored.as_ref().clone();
        if border > 0 {
            let (width, height) = checked_size(
                context.limits(),
                u64::from(pixels.width) + border * 2,
                u64::from(pixels.height) + border * 2,
            )?;
            let mut framed = canvas(width, height, rgba_of(&settings.border_colour)?)?;
            // The frame is the same on every side.
            let offset = i64::from((width - pixels.width) / 2);
            draw_over(&mut framed, &pixels, offset, offset, 1.0);
            pixels = framed;
        }
        if radius > 0.0 {
            let fill = match settings.corners {
                CornerFill::Colour => Some(rgba_of(&settings.corner_colour)?),
                CornerFill::Transparent => None,
            };
            pixels = round_corners(&pixels, radius, fill);
        }
        Ok(vec![NodeResult::out(with_pixels(&item, image, pixels))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::codes;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn settings(unit: BorderUnit, border: f64, radius: f64) -> BorderSettings {
        BorderSettings {
            unit,
            border,
            border_colour: "#00ff00".to_owned(),
            radius,
            corners: CornerFill::Transparent,
            corner_colour: "#ffffff".to_owned(),
        }
    }

    fn run(
        settings: BorderSettings,
        width: u32,
        height: u32,
    ) -> Result<crate::item::Item, NodeError> {
        Harness::new()
            .run(
                &Border::new(settings),
                pixel_item("a.png", width, height, 1),
                None,
            )
            .map(|results| only_output(results).1)
    }

    #[test]
    fn percent_borders_follow_the_shorter_edge() {
        // 25% of the shorter edge, 4, is 1 pixel.
        let item = run(settings(BorderUnit::Percent, 25.0, 0.0), 8, 4).unwrap();
        assert_eq!((item.meta.width, item.meta.height), (Some(10), Some(6)));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0), Some([0, 255, 0, 255]));
        assert_eq!(pixels.pixel(1, 1), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(8, 4), Some([0, 0, 255, 255]));
        assert_eq!(pixels.pixel(9, 5), Some([0, 255, 0, 255]));
    }

    #[test]
    fn rounded_corners_turn_transparent() {
        let item = run(settings(BorderUnit::Pixels, 0.0, 4.0), 12, 12).unwrap();
        assert_eq!((item.meta.width, item.meta.height), (Some(12), Some(12)));
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 0).unwrap()[3], 0);
        assert_eq!(pixels.pixel(6, 6), Some([0, 0, 255, 255]));
    }

    #[test]
    fn nothing_to_do_passes_the_item_on() {
        let item = pixel_item("a.png", 4, 2, 1);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(
            Harness::new()
                .run(
                    &Border::new(settings(BorderUnit::Percent, 1.0, 0.0)),
                    item,
                    None,
                )
                .unwrap(),
        );
        // 1% of 2 rounds to 0.
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }

    #[test]
    fn frames_larger_than_the_limits_fail() {
        let error = run(settings(BorderUnit::Pixels, 1_000.0, 0.0), 16_000, 1).unwrap_err();
        assert_eq!(error.code, codes::INVALID_DIMENSIONS);
    }
}
