//! Text watermark: text drawn over the image at a position, or repeated across it at an angle.
//! The native engine draws with its bundled fonts, so glyph shapes and widths differ from the
//! browser's system fonts (see `text.rs`); placement, size, colour and opacity follow it. Text the
//! bundled fonts cannot draw correctly fails the item.

use hexlode_format::catalogue::TextWatermarkSettings;

use crate::compose::{draw_over, js_round, rgba_of};
use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;
use crate::text::{self, TextStyle};

const LABEL: &str = "Text watermark";

/// Tiled text repeats with this much space between copies, in font sizes.
const TILE_GAP: f64 = 1.5;

/// Repeats the mark across the base, every other row shifted by half a step (`placeTiles`).
fn place_tiles(base: &mut Pixels, mark: &Pixels, gap: u32, opacity: f64) {
    let step_x = f64::from(mark.width) + f64::from(gap);
    let step_y = f64::from(mark.height) + f64::from(gap);
    let (width, height) = (f64::from(base.width), f64::from(base.height));
    let mut row = 0_u64;
    let mut y = -f64::from(mark.height) / 2.0;
    while y < height {
        let shift = if row.is_multiple_of(2) {
            0.0
        } else {
            step_x / 2.0
        };
        let mut x = -step_x + shift;
        while x < width {
            draw_over(base, mark, js_round(x) as i64, js_round(y) as i64, opacity);
            x += step_x;
        }
        row += 1;
        y += step_y;
    }
}

/// The Text watermark node.
pub struct TextWatermark {
    settings: TextWatermarkSettings,
}

impl TextWatermark {
    /// Text watermark with its settings.
    pub fn new(settings: TextWatermarkSettings) -> Self {
        Self { settings }
    }

    /// The watermarked pixels (`watermark`).
    fn watermark(&self, pixels: &Pixels, max_pixels: u64) -> Result<Pixels, NodeError> {
        let settings = &self.settings;
        let shorter = f64::from(pixels.width.min(pixels.height));
        let font_size = js_round(settings.size / 100.0 * shorter).max(1.0) as u32;
        let colour = rgba_of(&settings.colour);
        let opacity = settings.opacity / 100.0 * (f64::from(colour[3]) / 255.0);
        let style = TextStyle {
            size: font_size,
            colour,
            bold: settings.bold,
            font: settings.font,
            angle: if settings.tile { settings.angle } else { 0.0 },
        };
        let mark = text::render(settings.text.trim(), &style, max_pixels)?;
        let mut base = pixels.clone();
        if settings.tile {
            let gap = js_round(f64::from(font_size) * TILE_GAP) as u32;
            place_tiles(&mut base, &mark, gap, opacity);
            return Ok(base);
        }
        let margin = js_round(settings.margin / 100.0 * shorter) as u32;
        let spare = |side: u32, size: u32| {
            side.saturating_sub(size)
                .saturating_sub(margin.saturating_mul(2))
        };
        let (x, y) = settings.position.place(
            spare(pixels.width, mark.width),
            spare(pixels.height, mark.height),
        );
        draw_over(
            &mut base,
            &mark,
            i64::from(x) + i64::from(margin),
            i64::from(y) + i64::from(margin),
            opacity,
        );
        Ok(base)
    }
}

impl Node for TextWatermark {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        if self.settings.text.trim().is_empty() || self.settings.opacity == 0.0 {
            return Ok(vec![NodeResult::out(item)]);
        }
        if let Some(message) = text::refusal(self.settings.text.trim(), self.settings.font) {
            return Err(NodeError::new(codes::NOT_IMPLEMENTED, message));
        }
        // Positions follow the image as it is shown, so turned photos are made upright first.
        let pixels = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let marked = self.watermark(&pixels, context.limits().max_decode_bytes / 4)?;
        Ok(vec![NodeResult::out(with_upright_pixels(
            &item, image, marked,
        ))])
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use hexlode_format::catalogue::overlay::WatermarkFont;
    use hexlode_format::catalogue::size::Position;

    use super::*;
    use crate::item::Payload;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn settings() -> TextWatermarkSettings {
        TextWatermarkSettings {
            text: "Hexlode".to_owned(),
            position: Position::TopLeft,
            size: 25.0,
            opacity: 100.0,
            colour: "#00ff00".to_owned(),
            bold: false,
            margin: 0.0,
            ..TextWatermarkSettings::default()
        }
    }

    fn pixels(item: &crate::item::Item) -> Arc<Pixels> {
        let Payload::Image(image) = &item.payload else {
            panic!("expected an image");
        };
        image.pixels.get().unwrap().clone()
    }

    fn green(pixels: &Pixels, columns: std::ops::Range<u32>, rows: std::ops::Range<u32>) -> usize {
        rows.flat_map(move |y| columns.clone().map(move |x| (x, y)))
            .filter(|(x, y)| pixels.pixel(*x, *y).is_some_and(|p| p[1] > 128))
            .count()
    }

    #[test]
    fn empty_text_or_no_opacity_passes_the_item_on() {
        let node = TextWatermark::new(TextWatermarkSettings {
            text: "   ".to_owned(),
            ..settings()
        });
        let item = pixel_item("a.png", 48, 32, 6);
        let before = pixels(&item);
        let (_, after) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert!(Arc::ptr_eq(&before, &pixels(&after)));
        assert_eq!(after.meta.orientation, Some(6));
        let node = TextWatermark::new(TextWatermarkSettings {
            opacity: 0.0,
            ..settings()
        });
        let item = pixel_item("a.png", 48, 32, 1);
        let before = pixels(&item);
        let (_, after) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert!(Arc::ptr_eq(&before, &pixels(&after)));
    }

    #[test]
    fn the_font_setting_changes_the_drawn_text() {
        let drawn = |font| {
            let node = TextWatermark::new(TextWatermarkSettings { font, ..settings() });
            let (_, item) = only_output(
                Harness::new()
                    .run(&node, pixel_item("a.png", 160, 120, 1), None)
                    .unwrap(),
            );
            pixels(&item)
        };
        assert_ne!(drawn(WatermarkFont::SansSerif), drawn(WatermarkFont::Serif));
        assert_ne!(drawn(WatermarkFont::Serif), drawn(WatermarkFont::Monospace));
    }

    #[test]
    fn text_that_would_be_drawn_wrongly_fails_the_item() {
        let node = TextWatermark::new(TextWatermarkSettings {
            text: "مرحبا".to_owned(),
            ..settings()
        });
        let error = Harness::new()
            .run(&node, pixel_item("a.png", 160, 120, 1), None)
            .unwrap_err();
        assert_eq!(error.code, codes::NOT_IMPLEMENTED);
        assert!(error.message.contains("Arabic"), "{}", error.message);
    }

    #[test]
    fn text_lands_in_its_corner_of_the_upright_image() {
        let node = TextWatermark::new(settings());
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 160, 120, 6), None)
                .unwrap(),
        );
        assert_eq!((item.meta.width, item.meta.height), (Some(120), Some(160)));
        assert_eq!(item.meta.orientation, Some(1));
        let marked = pixels(&item);
        assert_eq!((marked.width, marked.height), (120, 160));
        // 25% of 120 is a 30 pixel font: the text sits in the top rows, none at the bottom.
        assert!(green(&marked, 0..120, 0..50) > 20);
        assert_eq!(green(&marked, 0..120, 80..160), 0);
    }

    #[test]
    fn bottom_right_text_keeps_its_margin() {
        let node = TextWatermark::new(TextWatermarkSettings {
            position: Position::BottomRight,
            margin: 10.0,
            size: 10.0,
            ..settings()
        });
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 200, 200, 1), None)
                .unwrap(),
        );
        let marked = pixels(&item);
        // A 20 pixel margin on the right and bottom stays clear.
        assert_eq!(green(&marked, 180..200, 0..200), 0);
        assert_eq!(green(&marked, 0..200, 180..200), 0);
        assert!(green(&marked, 100..180, 140..180) > 10);
        assert_eq!(green(&marked, 0..100, 0..100), 0);
    }

    #[test]
    fn tiles_cover_the_whole_image_and_opacity_blends() {
        let node = TextWatermark::new(TextWatermarkSettings {
            tile: true,
            opacity: 50.0,
            size: 10.0,
            ..settings()
        });
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 200, 200, 1), None)
                .unwrap(),
        );
        let marked = pixels(&item);
        for quarter in [(0, 0), (100, 0), (0, 100), (100, 100)] {
            let touched = (quarter.1..quarter.1 + 100)
                .flat_map(|y| (quarter.0..quarter.0 + 100).map(move |x| (x, y)))
                .filter(|(x, y)| marked.pixel(*x, *y).is_some_and(|p| p[1] > 0))
                .count();
            assert!(touched > 0, "nothing drawn in {quarter:?}");
        }
        // At half opacity no pixel turns fully green.
        assert!(marked.data.as_chunks::<4>().0.iter().all(|p| p[1] <= 128));
    }
}
