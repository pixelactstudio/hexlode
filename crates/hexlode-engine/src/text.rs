//! Text drawn into images, by Text watermark and Contact sheet (`images/text.ts`).
//!
//! The browser draws glyphs with the system fonts through a canvas (`offscreen-text.ts`). A native
//! build has no system font to rely on, so it draws with bundled fonts (see `fonts/README.md`):
//! Poppins for sans-serif, Noto Serif for serif and Noto Sans Mono for monospace, with Noto Sans
//! for the characters they lack. Bold is drawn by widening the strokes. The box around the glyphs,
//! its padding, the rotation and the colour follow the canvas renderer, so text is placed the same
//! way, but glyph shapes and widths differ.
//!
//! Glyphs are placed one after another from left to right. That draws scripts which need shaping or
//! right-to-left layout wrongly, so their characters, like any character no bundled font holds, are
//! never drawn: a `?` stands in for each, and [`drawable`] says what was replaced.

use ab_glyph::{Font, FontRef, OutlinedGlyph, PxScale, ScaleFont, point};
use hexlode_format::catalogue::overlay::WatermarkFont;

use crate::compose::Rgba;
use crate::diacritics::compose;
use crate::error::{NodeError, codes};
use crate::pixels::Pixels;

/// The warning for text drawn with `?` in place of characters the native engine cannot draw.
pub const TEXT_NOT_DRAWN: &str = "text_not_drawn";

/// Poppins Regular 4.004, under the SIL Open Font License 1.1 (`fonts/OFL.txt`).
const POPPINS: &[u8] = include_bytes!("../fonts/Poppins-Regular.ttf");
/// The Noto fonts 2.015, under the SIL Open Font License 1.1 (`fonts/OFL-Noto.txt`).
const SANS: &[u8] = include_bytes!("../fonts/NotoSans-Regular.ttf");
const SERIF: &[u8] = include_bytes!("../fonts/NotoSerif-Regular.ttf");
const MONOSPACE: &[u8] = include_bytes!("../fonts/NotoSansMono-Regular.ttf");

/// How many characters a message lists before counting the rest.
const LISTED_CHARACTERS: usize = 8;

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
    /// The typeface.
    pub font: WatermarkFont,
    /// Clockwise rotation in degrees.
    pub angle: f64,
}

/// The fonts of a typeface: its own first, then Noto Sans for what that one lacks.
fn fonts(choice: WatermarkFont) -> Result<Vec<FontRef<'static>>, NodeError> {
    let first = match choice {
        WatermarkFont::SansSerif => POPPINS,
        WatermarkFont::Serif => SERIF,
        WatermarkFont::Monospace => MONOSPACE,
    };
    [first, SANS]
        .into_iter()
        .map(|file| {
            FontRef::try_from_slice(file).map_err(|_| {
                NodeError::new(codes::CODEC_FAILED, "A bundled font could not be read.")
            })
        })
        .collect()
}

fn holds(font: &FontRef<'_>, character: char) -> bool {
    font.glyph_id(character).0 != 0
}

/// The script of a character that needs shaping or right-to-left layout.
fn script_of(character: char) -> Option<&'static str> {
    Some(match u32::from(character) {
        0x0590..=0x05ff | 0xfb1d..=0xfb4f => "Hebrew",
        0x0600..=0x06ff | 0x0750..=0x077f | 0x0870..=0x08ff | 0xfb50..=0xfdff | 0xfe70..=0xfefe => {
            "Arabic"
        }
        0x0700..=0x074f | 0x0860..=0x086f => "Syriac",
        0x0780..=0x07bf => "Thaana",
        0x07c0..=0x07ff => "N'Ko",
        0x0900..=0x097f | 0xa8e0..=0xa8ff => "Devanagari",
        0x0980..=0x09ff => "Bengali",
        0x0a00..=0x0a7f => "Gurmukhi",
        0x0a80..=0x0aff => "Gujarati",
        0x0b00..=0x0b7f => "Oriya",
        0x0b80..=0x0bff => "Tamil",
        0x0c00..=0x0c7f => "Telugu",
        0x0c80..=0x0cff => "Kannada",
        0x0d00..=0x0d7f => "Malayalam",
        0x0d80..=0x0dff => "Sinhala",
        0x0e00..=0x0e7f => "Thai",
        0x0e80..=0x0eff => "Lao",
        0x0f00..=0x0fff => "Tibetan",
        0x1000..=0x109f => "Myanmar",
        0x1780..=0x17ff => "Khmer",
        0x1800..=0x18af => "Mongolian",
        // Marks that turn the direction of what follows.
        0x200f | 0x202b | 0x202e | 0x2067 => "right-to-left",
        0x0800..=0x085f | 0x1_0800..=0x1_0fff | 0x1_e800..=0x1_efff => "other right-to-left",
        _ => return None,
    })
}

/// A mark that sits on the character before it.
fn is_mark(character: char) -> bool {
    matches!(
        u32::from(character),
        0x0300..=0x036f | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff | 0x20d0..=0x20ff | 0xfe20..=0xfe2f
    )
}

/// Characters a canvas shows nothing for: joiners, direction marks that keep left to right, and
/// variation selectors.
fn is_invisible(character: char) -> bool {
    matches!(
        u32::from(character),
        0x00ad | 0x034f | 0x200b..=0x200e | 0x202a | 0x202c | 0x202d | 0x2060..=0x2064 | 0x2066
            | 0x2068 | 0x2069 | 0xfe00..=0xfe0f | 0xfeff | 0xe_0100..=0xe_01ef
    )
}

/// What in a text the native engine cannot draw.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Undrawable {
    /// Scripts that need shaping or right-to-left layout, each once.
    pub scripts: Vec<&'static str>,
    /// Characters no bundled font holds, and marks it cannot place, each once.
    pub characters: Vec<char>,
}

impl Undrawable {
    pub fn is_empty(&self) -> bool {
        self.scripts.is_empty() && self.characters.is_empty()
    }

    /// Adds what another text could not show.
    pub fn merge(&mut self, other: &Self) {
        for script in &other.scripts {
            add_once(&mut self.scripts, *script);
        }
        for character in &other.characters {
            add_once(&mut self.characters, *character);
        }
    }

    /// Such as `Arabic text, which needs shaping or right-to-left layout`.
    pub fn describe(&self) -> String {
        let mut parts = Vec::new();
        if !self.scripts.is_empty() {
            parts.push(format!(
                "{} text, which needs shaping or right-to-left layout",
                self.scripts.join(" and ")
            ));
        }
        if !self.characters.is_empty() {
            let mut listed: Vec<String> = self
                .characters
                .iter()
                .take(LISTED_CHARACTERS)
                .map(|&character| format!("“{character}” (U+{:04X})", u32::from(character)))
                .collect();
            let more = self.characters.len().saturating_sub(LISTED_CHARACTERS);
            if more > 0 {
                listed.push(format!("{more} more"));
            }
            let noun = if self.characters.len() == 1 {
                "character"
            } else {
                "characters"
            };
            parts.push(format!("the {noun} {}", listed.join(", ")));
        }
        parts.join(", or ")
    }
}

fn add_once<T: PartialEq>(list: &mut Vec<T>, value: T) {
    if !list.contains(&value) {
        list.push(value);
    }
}

/// The text as these fonts can draw it: letters and marks put together, invisible characters left
/// out, every kind of white space as a space, as a canvas draws it, and `?` for the rest.
fn readable(fonts: &[FontRef<'_>], text: &str) -> (String, Undrawable) {
    let mut composed: Vec<char> = Vec::new();
    for character in text.chars() {
        if character.is_whitespace() {
            composed.push(' ');
            continue;
        }
        if character.is_control() || is_invisible(character) {
            continue;
        }
        if is_mark(character)
            && let Some(last) = composed.last_mut()
            && let Some(whole) = compose(*last, character)
        {
            *last = whole;
            continue;
        }
        composed.push(character);
    }
    let mut missing = Undrawable::default();
    let shown = composed
        .into_iter()
        .map(|character| {
            if let Some(script) = script_of(character) {
                add_once(&mut missing.scripts, script);
                '?'
            } else if character != ' '
                && (is_mark(character) || !fonts.iter().any(|font| holds(font, character)))
            {
                add_once(&mut missing.characters, character);
                '?'
            } else {
                character
            }
        })
        .collect();
    (shown, missing)
}

/// The text as `render` draws it in a typeface, and what it had to replace with `?`.
pub(crate) fn drawable(text: &str, font: WatermarkFont) -> Result<(String, Undrawable), NodeError> {
    Ok(readable(&fonts(font)?, text))
}

/// Why a text watermark cannot be drawn natively, if it cannot.
pub(crate) fn refusal(text: &str, font: WatermarkFont) -> Option<String> {
    match drawable(text, font) {
        Ok((_, missing)) if missing.is_empty() => None,
        Ok((_, missing)) => Some(format!(
            "The native engine cannot draw {}. Use an image watermark, or run the pipeline in \
             the browser.",
            missing.describe()
        )),
        Err(error) => Some(error.message),
    }
}

/// Glyph outlines laid out on a baseline through the origin, and their pixel bounds.
struct Laid {
    glyphs: Vec<OutlinedGlyph>,
    /// Left, top, right and bottom, in whole pixels from the origin.
    bounds: Option<[i64; 4]>,
}

/// Which font draws each character. A word one font holds whole is drawn in that font, so it does
/// not mix shapes.
fn assign(fonts: &[FontRef<'_>], text: &str) -> Vec<(char, usize)> {
    let mut chosen = Vec::new();
    for (index, word) in text.split(' ').enumerate() {
        if index > 0 {
            chosen.push((' ', 0));
        }
        let whole = fonts
            .iter()
            .position(|font| word.chars().all(|character| holds(font, character)));
        chosen.extend(word.chars().map(|character| {
            let face = whole
                .or_else(|| fonts.iter().position(|font| holds(font, character)))
                .unwrap_or(0);
            (character, face)
        }));
    }
    chosen
}

/// Lays the text out from the origin, kerned, with bold strokes as extra copies of each glyph.
fn lay_out(fonts: &[FontRef<'_>], text: &str, size: u32, bold: bool) -> Laid {
    let size = size.max(1) as f32;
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
    let (shown, _) = readable(fonts, text);
    for (character, face) in assign(fonts, &shown) {
        let font = &fonts[face];
        let units = font.units_per_em().unwrap_or(1000.0).max(1.0);
        let scale = PxScale::from(size * font.height_unscaled() / units);
        let scaled = font.as_scaled(scale);
        let id = font.glyph_id(character);
        if let Some((last_face, last)) = previous
            && last_face == face
        {
            pen += scaled.kern(last, id);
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
        previous = Some((face, id));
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
pub(crate) fn width(
    text: &str,
    font: WatermarkFont,
    size: u32,
    bold: bool,
) -> Result<u64, NodeError> {
    Ok(text_box(&lay_out(&fonts(font)?, text, size, bold), size).width)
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
    let laid = lay_out(&fonts(style.font)?, text, style.size, style.bold);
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
            font: WatermarkFont::SansSerif,
            angle,
        }
    }

    fn in_font(text: &str, font: WatermarkFont) -> Pixels {
        render(
            text,
            &TextStyle {
                font,
                ..style(40, false, 0.0)
            },
            LIMIT,
        )
        .unwrap()
    }

    #[test]
    fn each_typeface_has_its_own_font() {
        let sans = in_font("Hexlode 2026", WatermarkFont::SansSerif);
        let serif = in_font("Hexlode 2026", WatermarkFont::Serif);
        let monospace = in_font("Hexlode 2026", WatermarkFont::Monospace);
        assert_ne!(sans, serif);
        assert_ne!(sans, monospace);
        assert_ne!(serif, monospace);
        // Monospace gives narrow and wide letters the same room; other fonts do not.
        let width_of = |text: &str, font| width(text, font, 40, false).unwrap();
        for (font, even) in [
            (WatermarkFont::Monospace, true),
            (WatermarkFont::SansSerif, false),
        ] {
            let narrow = width_of("iiiiiiii", font);
            let wide = width_of("mmmmmmmm", font);
            assert_eq!(narrow * 10 > wide * 8, even, "{narrow} against {wide}");
        }
    }

    #[test]
    fn characters_poppins_lacks_are_drawn_with_noto_sans() {
        // Greek, Cyrillic and Vietnamese, and Vietnamese with its marks apart.
        for text in [
            "Ελλάδα",
            "Москва",
            "Tiếng Việt",
            "Tie\u{302}\u{301}ng Vie\u{323}\u{302}t",
        ] {
            for font in WatermarkFont::ALL {
                let (shown, missing) = drawable(text, *font).unwrap();
                assert!(missing.is_empty(), "{text}: {}", missing.describe());
                assert!(!shown.contains('?'), "{text}: {shown}");
                assert_ne!(in_font(text, *font), in_font("??????", *font));
            }
        }
        assert_eq!(
            in_font("Tiếng Việt", WatermarkFont::SansSerif),
            in_font(
                "Tie\u{302}\u{301}ng Vie\u{323}\u{302}t",
                WatermarkFont::SansSerif
            )
        );
    }

    #[test]
    fn what_cannot_be_drawn_shows_as_a_question_mark_and_is_named() {
        for (text, script) in [
            ("مرحبا", "Arabic"),
            ("שלום", "Hebrew"),
            // Poppins holds Devanagari, but placing its glyphs one by one would be wrong.
            ("नमस्ते", "Devanagari"),
            ("สวัสดี", "Thai"),
        ] {
            let (shown, missing) = drawable(text, WatermarkFont::SansSerif).unwrap();
            assert!(shown.chars().all(|c| c == '?'), "{text}: {shown}");
            assert_eq!(missing.scripts, [script]);
            assert_eq!(
                in_font(text, WatermarkFont::SansSerif),
                in_font(&shown, WatermarkFont::SansSerif)
            );
        }
        let (shown, missing) = drawable("A漢🎉漢", WatermarkFont::Serif).unwrap();
        assert_eq!(shown, "A???");
        assert_eq!(missing.characters, ['漢', '🎉']);
        assert_eq!(
            missing.describe(),
            "the characters “漢” (U+6F22), “🎉” (U+1F389)"
        );
        let (shown, missing) = drawable("©\u{fe0f} 2026\n", WatermarkFont::SansSerif).unwrap();
        assert_eq!(shown, "© 2026 ");
        assert!(missing.is_empty());
        assert_eq!(refusal("© Ada", WatermarkFont::SansSerif), None);
        assert_eq!(
            refusal("שלום", WatermarkFont::SansSerif).unwrap(),
            "The native engine cannot draw Hebrew text, which needs shaping or right-to-left \
             layout. Use an image watermark, or run the pipeline in the browser."
        );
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
            width("Hexlode", WatermarkFont::SansSerif, 40, false).unwrap()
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
        let narrow = |text: &str| width(text, WatermarkFont::SansSerif, 9, false).unwrap();
        assert!(narrow(&"x".repeat(50)) > narrow("x"));
    }
}
