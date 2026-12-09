//! Text drawn into images, by Text watermark and Contact sheet (`images/text.ts`).
//!
//! The browser draws glyphs with the system font through a canvas (`offscreen-text.ts`). A native
//! build has no system font to rely on, so it draws with the bundled Poppins Regular (see
//! `fonts/README.md`); bold is drawn by widening the strokes. The box around the glyphs, its
//! padding, the rotation and the colour follow the canvas renderer, so text is placed the same
//! way, but glyph shapes and widths differ.

use ab_glyph::{Font, FontRef, OutlinedGlyph, PxScale, ScaleFont, point};

use crate::compose::Rgba;
use crate::error::{NodeError, codes};
use crate::pixels::Pixels;

/// Poppins Regular 4.004, under the SIL Open Font License 1.1 (`fonts/OFL.txt`).
const FONT: &[u8] = include_bytes!("../fonts/Poppins-Regular.ttf");

/// Bold strokes are widened by this share of the font size.
const BOLD_STROKE: f32 = 0.035;

/// How text is drawn (`TextOptions`).
#[derive(Debug, Clone, Copy)]
pub(crate) struct TextStyle {
    /// Font size in pixels.
    pub size: u32,
    /// The text colour; its alpha is left to the caller's opacity, as the canvas renderer does.
    pub colour: Rgba,
    /// Bold text.
    pub bold: bool,
    /// Clockwise rotation in degrees.
    pub angle: f64,
}

fn font() -> Result<FontRef<'static>, NodeError> {
    FontRef::try_from_slice(FONT)
        .map_err(|_| NodeError::new(codes::CODEC_FAILED, "The bundled font could not be read."))
}

/// Glyph outlines laid out on a baseline through the origin, and their pixel bounds.
struct Laid {
    glyphs: Vec<OutlinedGlyph>,
    /// Left, top, right and bottom, in whole pixels from the origin.
    bounds: Option<[i64; 4]>,
}

/// Lays the text out from the origin, kerned, with bold strokes as extra copies of each glyph.
fn lay_out(font: &FontRef<'_>, text: &str, size: u32, bold: bool) -> Laid {
    let size = size.max(1) as f32;
    let units = font.units_per_em().unwrap_or(1000.0).max(1.0);
    let scale = PxScale::from(size * font.height_unscaled() / units);
    let scaled = font.as_scaled(scale);
    let stroke = if bold { size * BOLD_STROKE } else { 0.0 };
    let offsets: &[f32] = if stroke >= 0.25 {
        &[0.0, 0.5, 1.0]
    } else {
        &[0.0]
    };
    let mut glyphs = Vec::new();
    let mut bounds: Option<[i64; 4]> = None;
    let mut pen = 0.0_f32;
    let mut previous = None;
    for character in text.chars() {
        // A canvas draws every kind of white space, line breaks included, as a space.
        let character = if character.is_whitespace() {
            ' '
        } else {
            character
        };
        let id = font.glyph_id(character);
        if let Some(previous) = previous {
            pen += scaled.kern(previous, id);
        }
        for offset in offsets {
            let glyph = id.with_scale_and_position(scale, point(pen + offset * stroke, 0.0));
            let Some(outlined) = font.outline_glyph(glyph) else {
                continue;
            };
            let edges = outlined.px_bounds();
            let found = [
                edges.min.x.floor() as i64,
                edges.min.y.floor() as i64,
                edges.max.x.ceil() as i64,
                edges.max.y.ceil() as i64,
            ];
            bounds = Some(bounds.map_or(found, |known| {
                [
                    known[0].min(found[0]),
                    known[1].min(found[1]),
                    known[2].max(found[2]),
                    known[3].max(found[3]),
                ]
            }));
            glyphs.push(outlined);
        }
        pen += scaled.h_advance(id) + stroke;
        previous = Some(id);
    }
    Laid { glyphs, bounds }
}

/// The unrotated box: the glyphs' bounds with padding around them, and where the origin sits.
struct TextBox {
    width: u64,
    height: u64,
    origin_x: i64,
    origin_y: i64,
}

fn text_box(laid: &Laid, size: u32) -> TextBox {
    let [left, top, right, bottom] = laid.bounds.unwrap_or([0, 0, 0, 0]);
    let padding = i64::from(size.div_ceil(20)) + 1;
    let width = (right - left).max(0) + padding * 2;
    let height = (bottom - top).max(0) + padding * 2;
    TextBox {
        width: width.unsigned_abs(),
        height: height.unsigned_abs(),
        origin_x: padding - left,
        origin_y: padding - top,
    }
}

/// The width of the text as `render` draws it without rotation, to fit labels.
pub(crate) fn width(text: &str, size: u32, bold: bool) -> Result<u64, NodeError> {
    let font = font()?;
    Ok(text_box(&lay_out(&font, text, size, bold), size).width)
}

fn too_large() -> NodeError {
    NodeError::new(
        codes::INVALID_DIMENSIONS,
        "The text is too large to draw on this image.",
    )
}

/// The coverage of a mask at a point between pixel centres, 0 outside it.
fn sample(mask: &[u8], width: u64, height: u64, x: f64, y: f64) -> f64 {
    let x0 = x.floor();
    let y0 = y.floor();
    let fx = x - x0;
    let fy = y - y0;
    let at = |column: f64, row: f64| -> f64 {
        if column < 0.0 || row < 0.0 || column >= width as f64 || row >= height as f64 {
            return 0.0;
        }
        let index = row as u64 * width + column as u64;
        usize::try_from(index)
            .ok()
            .and_then(|index| mask.get(index))
            .map_or(0.0, |value| f64::from(*value))
    };
    let top = at(x0, y0) * (1.0 - fx) + at(x0 + 1.0, y0) * fx;
    let bottom = at(x0, y0 + 1.0) * (1.0 - fx) + at(x0 + 1.0, y0 + 1.0) * fx;
    top * (1.0 - fy) + bottom * fy
}

/// The text in its colour on a transparent background, cropped close to the glyphs with a little
/// padding, rotated about its centre (`TextRenderer.render`). Fails when the text would need more
/// than `max_pixels` pixels.
pub(crate) fn render(text: &str, style: &TextStyle, max_pixels: u64) -> Result<Pixels, NodeError> {
    let font = font()?;
    let laid = lay_out(&font, text, style.size, style.bold);
    let area = text_box(&laid, style.size);
    let mask_pixels = area.width.checked_mul(area.height).ok_or_else(too_large)?;
    if mask_pixels > max_pixels {
        return Err(too_large());
    }
    let mut mask = vec![0_u8; usize::try_from(mask_pixels).map_err(|_| too_large())?];
    for glyph in &laid.glyphs {
        let edges = glyph.px_bounds();
        let left = edges.min.x.floor() as i64 + area.origin_x;
        let top = edges.min.y.floor() as i64 + area.origin_y;
        glyph.draw(|x, y, coverage| {
            let (column, row) = (left + i64::from(x), top + i64::from(y));
            if column < 0 || row < 0 {
                return;
            }
            let (column, row) = (column.unsigned_abs(), row.unsigned_abs());
            if column >= area.width || row >= area.height {
                return;
            }
            let Ok(index) = usize::try_from(row * area.width + column) else {
                return;
            };
            if let Some(cell) = mask.get_mut(index) {
                let value = (coverage.clamp(0.0, 1.0) * 255.0).round() as u8;
                *cell = (*cell).max(value);
            }
        });
    }
    let radians = style.angle.to_radians();
    let (sin, cos) = radians.sin_cos();
    let (box_width, box_height) = (area.width as f64, area.height as f64);
    let width = (box_width * cos.abs() + box_height * sin.abs())
        .ceil()
        .max(1.0);
    let height = (box_width * sin.abs() + box_height * cos.abs())
        .ceil()
        .max(1.0);
    if width * height > max_pixels as f64
        || width > f64::from(u32::MAX)
        || height > f64::from(u32::MAX)
    {
        return Err(too_large());
    }
    let (out_width, out_height) = (width as u32, height as u32);
    let count =
        usize::try_from(u64::from(out_width) * u64::from(out_height)).map_err(|_| too_large())?;
    let mut data = Vec::with_capacity(count.checked_mul(4).ok_or_else(too_large)?);
    let [red, green, blue, _] = style.colour;
    for row in 0..out_height {
        let dy = f64::from(row) + 0.5 - height / 2.0;
        for column in 0..out_width {
            let dx = f64::from(column) + 0.5 - width / 2.0;
            // Back from the turned canvas into the unturned box.
            let u = dx * cos + dy * sin;
            let v = -dx * sin + dy * cos;
            let coverage = sample(
                &mask,
                area.width,
                area.height,
                u + box_width / 2.0 - 0.5,
                v + box_height / 2.0 - 0.5,
            );
            data.extend_from_slice(&[red, green, blue, coverage.round().clamp(0.0, 255.0) as u8]);
        }
    }
    Pixels::new(out_width, out_height, data).ok_or_else(too_large)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: u64 = 100_000_000;

    fn style(size: u32, bold: bool, angle: f64) -> TextStyle {
        TextStyle {
            size,
            colour: [10, 20, 30, 255],
            bold,
            angle,
        }
    }

    fn inked(pixels: &Pixels) -> usize {
        pixels
            .data
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|pixel| pixel[3] > 128)
            .count()
    }

    #[test]
    fn text_is_drawn_in_its_colour_inside_padding() {
        let pixels = render("Hexlode", &style(40, false, 0.0), LIMIT).unwrap();
        assert!(
            pixels.width > pixels.height,
            "{}x{}",
            pixels.width,
            pixels.height
        );
        assert!(inked(&pixels) > 100);
        let padding = 40_u32.div_ceil(20) + 1;
        for x in 0..pixels.width {
            assert_eq!(pixels.pixel(x, 0).unwrap()[3], 0);
        }
        for y in 0..pixels.height {
            assert_eq!(pixels.pixel(padding - 1, y).unwrap()[3], 0);
        }
        let ink = pixels
            .data
            .as_chunks::<4>()
            .0
            .iter()
            .find(|pixel| pixel[3] == 255)
            .unwrap();
        assert_eq!(&ink[..3], &[10, 20, 30]);
        assert_eq!(
            u64::from(pixels.width),
            width("Hexlode", 40, false).unwrap()
        );
    }

    #[test]
    fn bold_text_is_wider_and_heavier() {
        let regular = render("Hexlode", &style(40, false, 0.0), LIMIT).unwrap();
        let bold = render("Hexlode", &style(40, true, 0.0), LIMIT).unwrap();
        assert!(bold.width > regular.width);
        assert!(inked(&bold) > inked(&regular));
    }

    #[test]
    fn a_quarter_turn_swaps_the_sides() {
        let flat = render("Wide text", &style(30, false, 0.0), LIMIT).unwrap();
        let turned = render("Wide text", &style(30, false, 90.0), LIMIT).unwrap();
        assert!(turned.width.abs_diff(flat.height) <= 1);
        assert!(turned.height.abs_diff(flat.width) <= 1);
        let tilted = render("Wide text", &style(30, false, -30.0), LIMIT).unwrap();
        assert!(tilted.height > flat.height);
    }

    #[test]
    fn empty_and_oversized_text() {
        let blank = render(" ", &style(10, false, 0.0), LIMIT).unwrap();
        assert_eq!(inked(&blank), 0);
        let error = render("Hexlode", &style(4000, false, 0.0), 1000).unwrap_err();
        assert_eq!(error.code, codes::INVALID_DIMENSIONS);
        assert!(width(&"x".repeat(50), 9, false).unwrap() > width("x", 9, false).unwrap());
    }
}
