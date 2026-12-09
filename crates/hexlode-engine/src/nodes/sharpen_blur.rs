//! Sharpen / Blur: sharpens, or blurs the whole image or an area of it.

use hexlode_format::catalogue::SharpenBlurSettings;
use hexlode_format::catalogue::colour::{EffectRegion, SharpenEffect};

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_pixels, with_upright_pixels};
use crate::imaging::blur::{gaussian_blur, sharpen};
use crate::imaging::colour::js_round;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

fn effect(pixels: &Pixels, settings: &SharpenBlurSettings) -> Pixels {
    match settings.effect {
        SharpenEffect::Blur => gaussian_blur(pixels, settings.radius),
        SharpenEffect::Sharpen => sharpen(pixels, settings.radius, settings.amount / 100.0),
    }
}

/// A percentage of a side as a pixel position, kept between 0 and the side.
fn position(percent: f64, side: u32) -> u32 {
    js_round((percent / 100.0) * f64::from(side)).clamp(0.0, f64::from(side)) as u32
}

/// Applies the effect to the area only, reading pixels around it so its edges blend
/// (`effectInArea`).
fn effect_in_area(pixels: Pixels, settings: &SharpenBlurSettings) -> Pixels {
    let area = &settings.area;
    let x = position(area.x, pixels.width);
    let y = position(area.y, pixels.height);
    let right = position(area.x + area.width, pixels.width);
    let bottom = position(area.y + area.height, pixels.height);
    if right <= x || bottom <= y {
        return pixels;
    }
    // The radius is at most 100, so the margin fits.
    let margin = (settings.radius * 3.0).ceil() as u32;
    let left = x.saturating_sub(margin);
    let top = y.saturating_sub(margin);
    let around = pixels.crop(
        left,
        top,
        right.saturating_add(margin).min(pixels.width) - left,
        bottom.saturating_add(margin).min(pixels.height) - top,
    );
    let changed = effect(&around, settings).crop(x - left, y - top, right - x, bottom - y);
    // Opaque copy: replace the area's pixels instead of blending over them.
    let mut result = pixels;
    let row_bytes = changed.width as usize * 4;
    for (row, line) in changed.data.chunks_exact(row_bytes).enumerate() {
        let at = ((y as usize + row) * result.width as usize + x as usize) * 4;
        result.data[at..at + row_bytes].copy_from_slice(line);
    }
    result
}

/// The Sharpen / Blur node. Sharpening by 0 passes items on untouched.
pub struct SharpenBlur {
    settings: SharpenBlurSettings,
}

impl SharpenBlur {
    /// Sharpen / Blur with its settings.
    pub fn new(settings: SharpenBlurSettings) -> Self {
        Self { settings }
    }
}

impl Node for SharpenBlur {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Sharpen / Blur"));
        };
        let image = image_of(&item, "Sharpen / Blur")?;
        let settings = &self.settings;
        if settings.effect == SharpenEffect::Sharpen && settings.amount == 0.0 {
            return Ok(vec![NodeResult::out(item)]);
        }
        let stored = pixels_of(image, context)?;
        if settings.region == EffectRegion::Whole {
            let result = effect(&stored, settings);
            return Ok(vec![NodeResult::out(with_pixels(&item, image, result))]);
        }
        // The area is measured on the upright image, so turn it upright first.
        let upright = stored
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let result = effect_in_area(upright, settings);
        Ok(vec![NodeResult::out(with_upright_pixels(
            &item, image, result,
        ))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use hexlode_format::catalogue::colour::PercentArea;

    fn settings(
        effect: SharpenEffect,
        region: EffectRegion,
        area: PercentArea,
    ) -> SharpenBlurSettings {
        SharpenBlurSettings {
            effect,
            radius: 2.0,
            amount: 100.0,
            region,
            area,
        }
    }

    fn reds(pixels: &Pixels, y: u32) -> Vec<u8> {
        (0..pixels.width)
            .map(|x| pixels.pixel(x, y).unwrap()[0])
            .collect()
    }

    #[test]
    fn blurring_softens_the_middle_edge() {
        let node = SharpenBlur::new(settings(
            SharpenEffect::Blur,
            EffectRegion::Whole,
            PercentArea::default(),
        ));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 12, 2, 1), None)
                .unwrap(),
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        let row = reds(&pixels, 0);
        // Far from the edge the colours stay; next to it they mix.
        assert_eq!(row[0], 255);
        assert_eq!(row[11], 0);
        assert!(row[5] < 255 && row[5] > 127);
        assert!(row[6] < 128 && row[6] > 0);
    }

    #[test]
    fn an_area_blurs_only_inside_it_and_turns_the_image_upright() {
        // Stored 12 by 2 with orientation 6: upright it is 2 wide and 12 tall, red on top.
        let area = PercentArea {
            x: 0.0,
            y: 0.0,
            width: 100.0,
            height: 50.0,
        };
        let node = SharpenBlur::new(settings(SharpenEffect::Blur, EffectRegion::Area, area));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 12, 2, 6), None)
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.orientation),
            (Some(2), Some(12), Some(1))
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        // The area is the top half, rows 0 to 5: row 5 reads blue below it and mixes.
        assert!(pixels.pixel(0, 5).unwrap()[2] > 0);
        // Row 6 is outside the area and keeps its blue.
        assert_eq!(pixels.pixel(0, 6), Some([0, 0, 255, 255]));
        assert_eq!(pixels.pixel(1, 0), Some([255, 0, 0, 255]));
    }

    #[test]
    fn an_empty_area_changes_nothing_but_the_orientation() {
        let area = PercentArea {
            x: 50.0,
            y: 50.0,
            width: 0.0,
            height: 10.0,
        };
        let upright = crate::source::tests::halves(4, 2);
        let result = effect_in_area(
            upright.clone(),
            &settings(SharpenEffect::Blur, EffectRegion::Area, area),
        );
        assert_eq!(result, upright);
    }

    #[test]
    fn sharpening_by_nothing_passes_the_item_on() {
        let mut no_amount = settings(
            SharpenEffect::Sharpen,
            EffectRegion::Whole,
            PercentArea::default(),
        );
        no_amount.amount = 0.0;
        let item = pixel_item("a.png", 4, 2, 6);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(
            Harness::new()
                .run(&SharpenBlur::new(no_amount), item, None)
                .unwrap(),
        );
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
        assert_eq!(same.meta.orientation, Some(6));
    }
}
