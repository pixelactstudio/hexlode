//! Pad / Extend: adds space around the upright image to reach an aspect ratio, with an optional
//! margin, filled with a colour or a blurred copy of the image.
//!
//! The blurred fill scales with `fast_image_resize`'s bilinear filter where the browser uses
//! jSquash's triangle filter. Both are the same tent kernel, but rounding and alpha handling
//! differ, so blurred fills can differ from the browser's by a few levels. Colour fills and the
//! placed image match exactly.

use hexlode_format::catalogue::PadSettings;
use hexlode_format::catalogue::size::{PadFill, ResizeMethod};

use super::resize::scale;
use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::imaging::blur::gaussian_blur;
use crate::imaging::checked_size;
use crate::imaging::colour::{js_round, rgba_of};
use crate::imaging::compose::{canvas, draw_over};
use crate::limits::ItemLimits;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

/// The blurred fill is built this small, then scaled up, which also softens it.
const BLUR_FILL_EDGE: f64 = 96.0;
/// Blur strength of the fill, as a share of its longest edge.
const BLUR_FILL_SIGMA: f64 = 0.04;

/// The canvas that gives an upright image the chosen ratio, and where the image sits on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PadPlan {
    /// Canvas width.
    pub width: u32,
    /// Canvas height.
    pub height: u32,
    /// Where the image's left edge sits.
    pub x: u32,
    /// Where the image's top edge sits.
    pub y: u32,
}

/// Plans the canvas for an upright image (`planPad`). `None` when the canvas would be larger
/// than any image can be.
pub fn plan_pad(settings: &PadSettings, width: u32, height: u32) -> Option<PadPlan> {
    let ratio = settings.aspect.ratio();
    let (w, h) = (f64::from(width), f64::from(height));
    let margin = js_round((settings.margin / 100.0) * w.max(h));
    let inner_width = w + margin * 2.0;
    let inner_height = h + margin * 2.0;
    // Narrower than the ratio: add width. Otherwise add height.
    let (size_width, size_height) = if inner_width / inner_height < ratio {
        (
            inner_width.max(js_round(inner_height * ratio)),
            inner_height,
        )
    } else {
        (inner_width, inner_height.max(js_round(inner_width / ratio)))
    };
    let largest = f64::from(u32::MAX);
    let fits = |value: f64| (0.0..=largest).contains(&value);
    if !(fits(size_width) && fits(size_height)) {
        return None;
    }
    let (size_width, size_height) = (size_width as u32, size_height as u32);
    let (inner_width, inner_height, margin) =
        (inner_width as u32, inner_height as u32, margin as u32);
    let (x, y) = settings
        .aspect
        .position
        .place(size_width - inner_width, size_height - inner_height);
    Some(PadPlan {
        width: size_width,
        height: size_height,
        x: x + margin,
        y: y + margin,
    })
}

/// Scales with the triangle filter, refusing sizes whose pixels would pass the memory limit.
fn bounded_scale(
    pixels: &Pixels,
    width: u32,
    height: u32,
    limits: &ItemLimits,
) -> Result<Pixels, NodeError> {
    if u64::from(width) * u64::from(height) * 4 > limits.max_decode_bytes {
        return Err(NodeError::new(
            codes::INVALID_DIMENSIONS,
            "The blurred fill would be larger than Hexlode can make.",
        ));
    }
    scale(pixels, width, height, ResizeMethod::Triangle)
}

/// The image scaled to cover the canvas, blurred (`blurredFill`).
fn blurred_fill(
    pixels: &Pixels,
    width: u32,
    height: u32,
    limits: &ItemLimits,
) -> Result<Pixels, NodeError> {
    let shrink = (BLUR_FILL_EDGE / f64::from(width.max(height))).min(1.0);
    // Both are at most the canvas size.
    let small_width = js_round(f64::from(width) * shrink).max(1.0) as u32;
    let small_height = js_round(f64::from(height) * shrink).max(1.0) as u32;
    let cover = (f64::from(small_width) / f64::from(pixels.width))
        .max(f64::from(small_height) / f64::from(pixels.height));
    // The cover scale is at most the canvas edge, so these fit.
    let scaled_width = small_width.max(js_round(f64::from(pixels.width) * cover) as u32);
    let scaled_height = small_height.max(js_round(f64::from(pixels.height) * cover) as u32);
    let scaled = bounded_scale(pixels, scaled_width, scaled_height, limits)?;
    let centred = scaled.crop(
        (scaled_width - small_width) / 2,
        (scaled_height - small_height) / 2,
        small_width,
        small_height,
    );
    let sigma = f64::from(small_width.max(small_height)) * BLUR_FILL_SIGMA;
    bounded_scale(&gaussian_blur(&centred, sigma), width, height, limits)
}

/// The Pad / Extend node. Images that already have the ratio, with no margin, pass on
/// untouched.
pub struct Pad {
    settings: PadSettings,
}

impl Pad {
    /// Pad / Extend with its settings.
    pub fn new(settings: PadSettings) -> Self {
        Self { settings }
    }
}

impl Node for Pad {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Pad / Extend"));
        };
        let image = image_of(&item, "Pad / Extend")?;
        let (width, height) = item.meta.display_size();
        let too_large = || {
            NodeError::new(
                codes::INVALID_DIMENSIONS,
                "The padded image would be larger than Hexlode can make.",
            )
        };
        let plan = plan_pad(&self.settings, width, height).ok_or_else(too_large)?;
        if plan.width == width && plan.height == height {
            return Ok(vec![NodeResult::out(item)]);
        }
        let (canvas_width, canvas_height) = checked_size(
            context.limits(),
            u64::from(plan.width),
            u64::from(plan.height),
        )?;
        let pixels = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let mut base = match self.settings.fill {
            PadFill::Blur => blurred_fill(&pixels, canvas_width, canvas_height, context.limits())?,
            PadFill::Colour => {
                canvas(canvas_width, canvas_height, rgba_of(&self.settings.colour)?)?
            }
        };
        draw_over(
            &mut base,
            &pixels,
            i64::from(plan.x),
            i64::from(plan.y),
            1.0,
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
    use hexlode_format::catalogue::AspectSettings;
    use hexlode_format::catalogue::size::{Aspect, Position};

    fn settings(aspect: Aspect, position: Position, fill: PadFill, margin: f64) -> PadSettings {
        PadSettings {
            aspect: AspectSettings {
                aspect,
                custom_width: 1.0,
                custom_height: 1.0,
                position,
            },
            fill,
            colour: "#00ff00".to_owned(),
            margin,
        }
    }

    #[test]
    fn plans_add_width_or_height() {
        let square = plan_pad(
            &settings(Aspect::Square, Position::Center, PadFill::Colour, 0.0),
            48,
            32,
        )
        .unwrap();
        assert_eq!(
            square,
            PadPlan {
                width: 48,
                height: 48,
                x: 0,
                y: 8
            }
        );
        let left = plan_pad(
            &settings(Aspect::Square, Position::TopLeft, PadFill::Colour, 0.0),
            32,
            48,
        )
        .unwrap();
        assert_eq!(
            left,
            PadPlan {
                width: 48,
                height: 48,
                x: 0,
                y: 0
            }
        );
        let right = plan_pad(
            &settings(Aspect::Square, Position::Right, PadFill::Colour, 0.0),
            32,
            48,
        )
        .unwrap();
        assert_eq!(
            right,
            PadPlan {
                width: 48,
                height: 48,
                x: 16,
                y: 0
            }
        );
        // A 10% margin of the longer edge (5) on every side, then square.
        let margin = plan_pad(
            &settings(Aspect::Square, Position::Center, PadFill::Colour, 10.0),
            48,
            32,
        )
        .unwrap();
        assert_eq!(
            margin,
            PadPlan {
                width: 58,
                height: 58,
                x: 5,
                y: 13
            }
        );
    }

    #[test]
    fn colour_padding_places_the_upright_image() {
        let node = Pad::new(settings(
            Aspect::Square,
            Position::Center,
            PadFill::Colour,
            0.0,
        ));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 48, 32, 1), None)
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(48), Some(48), Some(1))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(24, 0), Some([0, 255, 0, 255]));
        assert_eq!(pixels.pixel(4, 8), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(44, 39), Some([0, 0, 255, 255]));
        assert_eq!(pixels.pixel(24, 47), Some([0, 255, 0, 255]));
    }

    #[test]
    fn padding_turns_tagged_images_upright() {
        // Stored 48 by 32 with orientation 6: upright 32 wide and 48 tall, red on top.
        let node = Pad::new(settings(
            Aspect::Square,
            Position::Center,
            PadFill::Colour,
            0.0,
        ));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 48, 32, 6), None)
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(48), Some(48), Some(1))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(pixels.pixel(0, 24), Some([0, 255, 0, 255]));
        assert_eq!(pixels.pixel(24, 4), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(24, 44), Some([0, 0, 255, 255]));
    }

    #[test]
    fn blurred_fills_cover_the_canvas() {
        let node = Pad::new(settings(
            Aspect::Square,
            Position::Center,
            PadFill::Blur,
            0.0,
        ));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 48, 32, 1), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!((pixels.width, pixels.height), (48, 48));
        assert!(!pixels.has_transparency());
        // The fill above the image is the image's colours, red on the left, blue on the right.
        let left = pixels.pixel(2, 2).unwrap();
        let right = pixels.pixel(45, 2).unwrap();
        assert!(left[0] > left[2]);
        assert!(right[2] > right[0]);
        assert_eq!(pixels.pixel(4, 24), Some([255, 0, 0, 255]));
    }

    #[test]
    fn images_with_the_ratio_pass_on() {
        let node = Pad::new(settings(
            Aspect::Square,
            Position::Center,
            PadFill::Colour,
            0.0,
        ));
        let item = pixel_item("a.png", 16, 16, 1);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }

    #[test]
    fn canvases_past_the_limits_fail() {
        let mut wide = settings(Aspect::Custom, Position::Center, PadFill::Colour, 0.0);
        wide.aspect.custom_width = 1_000.0;
        let error = Harness::new()
            .run(&Pad::new(wide), pixel_item("a.png", 48, 32, 1), None)
            .unwrap_err();
        assert_eq!(error.code, codes::INVALID_DIMENSIONS);
    }
}
