//! Building images from parts, as `images/compose.ts` and `images/colour.ts` do: blank canvases,
//! placing one image over another, replacing transparency, and the colours node settings hold.

use crate::pixels::Pixels;

/// A colour as red, green, blue and alpha bytes.
pub(crate) type Rgba = [u8; 4];

/// Opaque white.
pub(crate) const WHITE: Rgba = [255, 255, 255, 255];
/// Fully transparent.
pub(crate) const CLEAR: Rgba = [0, 0, 0, 0];

/// A `#rrggbb` or `#rrggbbaa` colour (`rgbaOf`). Settings are checked when the pipeline is read,
/// so anything else is read as opaque black instead of failing.
pub(crate) fn rgba_of(hex: &str) -> Rgba {
    let digits = hex.strip_prefix('#').unwrap_or(hex);
    let byte = |at: usize| {
        digits
            .get(at..at + 2)
            .and_then(|pair| u8::from_str_radix(pair, 16).ok())
    };
    match (digits.len(), byte(0), byte(2), byte(4)) {
        (6, Some(red), Some(green), Some(blue)) => [red, green, blue, 255],
        (8, Some(red), Some(green), Some(blue)) => [red, green, blue, byte(6).unwrap_or(255)],
        _ => [0, 0, 0, 255],
    }
}

/// `#rrggbb` from channel values, each rounded (`hexOf`).
pub(crate) fn hex_of(red: f64, green: f64, blue: f64) -> String {
    let byte = |value: f64| value.round().clamp(0.0, 255.0) as u8;
    format!("#{:02x}{:02x}{:02x}", byte(red), byte(green), byte(blue))
}

/// Relative luminance with the Rec. 709 weights, on stored values (`lumaOf`).
pub(crate) fn luma_of(red: u8, green: u8, blue: u8) -> f64 {
    0.2126 * f64::from(red) + 0.7152 * f64::from(green) + 0.0722 * f64::from(blue)
}

/// `Math.round`: halves round up, also below zero.
pub(crate) fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// A byte as a `Uint8ClampedArray` stores it: rounded half to even, clamped to 0 to 255.
fn clamped(value: f64) -> u8 {
    value.round_ties_even().clamp(0.0, 255.0) as u8
}

/// A canvas filled with one colour (`canvas`), or `None` when it would not fit in memory.
pub(crate) fn canvas(width: u32, height: u32, colour: Rgba) -> Option<Pixels> {
    let count = usize::try_from(width)
        .ok()?
        .checked_mul(usize::try_from(height).ok()?)?;
    count.checked_mul(4)?;
    let data = colour.repeat(count);
    Pixels::new(width, height, data)
}

/// Blends one pixel over another with source-over compositing, in place (`blendAt`). `alpha` is
/// the top pixel's alpha, 0 to 255, already scaled by any opacity.
fn blend_at(target: &mut [u8], colour: [u8; 3], alpha: f64) {
    if alpha <= 0.0 || target.len() < 4 {
        return;
    }
    if alpha >= 255.0 {
        target[..3].copy_from_slice(&colour);
        target[3] = 255;
        return;
    }
    let a = alpha / 255.0;
    let below = f64::from(target[3]) / 255.0;
    let out = a + below * (1.0 - a);
    if out <= 0.0 {
        return;
    }
    for (channel, top) in target.iter_mut().zip(colour) {
        let mixed = (f64::from(top) * a + f64::from(*channel) * below * (1.0 - a)) / out;
        *channel = clamped(mixed);
    }
    target[3] = clamped(out * 255.0);
}

/// Draws `top` over `base` with its top left corner at `(x, y)`, clipped to `base`, scaling
/// top's alpha by `opacity` (`drawOver`).
pub(crate) fn draw_over(base: &mut Pixels, top: &Pixels, x: i64, y: i64, opacity: f64) {
    let base_width = i64::from(base.width);
    let top_width = i64::from(top.width);
    let left = x.max(0);
    let right = base_width.min(x.saturating_add(top_width));
    let upper = y.max(0);
    let lower = i64::from(base.height).min(y.saturating_add(i64::from(top.height)));
    if left >= right || upper >= lower {
        return;
    }
    let span = usize::try_from(right - left).unwrap_or(0);
    for row in upper..lower {
        let (Ok(from), Ok(at)) = (
            usize::try_from(((row - y) * top_width + (left - x)) * 4),
            usize::try_from((row * base_width + left) * 4),
        ) else {
            continue;
        };
        let (Some(source), Some(target)) = (
            top.data.get(from..from + span * 4),
            base.data.get_mut(at..at + span * 4),
        ) else {
            continue;
        };
        let targets = target.as_chunks_mut::<4>().0;
        for (pixel, below) in source.as_chunks::<4>().0.iter().zip(targets) {
            let alpha = f64::from(pixel[3]) * opacity;
            blend_at(below, [pixel[0], pixel[1], pixel[2]], alpha);
        }
    }
}

/// The image over a solid colour, fully opaque when the colour is (`flatten`).
pub(crate) fn flatten(pixels: &Pixels, colour: Rgba) -> Pixels {
    let mut flat = pixels.clone();
    for pixel in flat.data.as_chunks_mut::<4>().0 {
        let top = [pixel[0], pixel[1], pixel[2]];
        let alpha = f64::from(pixel[3]);
        pixel.copy_from_slice(&colour);
        blend_at(pixel, top, alpha);
    }
    flat
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(width: u32, height: u32, colour: Rgba) -> Pixels {
        canvas(width, height, colour).unwrap()
    }

    #[test]
    fn colours_parse_with_and_without_alpha() {
        assert_eq!(rgba_of("#ff8000"), [255, 128, 0, 255]);
        assert_eq!(rgba_of("#ff800080"), [255, 128, 0, 128]);
        assert_eq!(rgba_of("nonsense"), [0, 0, 0, 255]);
        assert_eq!(hex_of(127.5, 0.0, 255.0), "#8000ff");
        assert!(luma_of(255, 255, 255) > 254.9);
        assert!((js_round(-0.5) - 0.0).abs() < f64::EPSILON);
        assert!((js_round(-1.5) + 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn opaque_pixels_replace_and_clear_pixels_keep() {
        let mut base = solid(4, 4, [0, 0, 255, 255]);
        let mut top = solid(2, 2, [255, 0, 0, 255]);
        top.data[3] = 0;
        draw_over(&mut base, &top, 1, 1, 1.0);
        assert_eq!(base.pixel(1, 1), Some([0, 0, 255, 255]));
        assert_eq!(base.pixel(2, 1), Some([255, 0, 0, 255]));
        assert_eq!(base.pixel(0, 0), Some([0, 0, 255, 255]));
    }

    #[test]
    fn drawing_clips_at_every_edge() {
        let mut base = solid(3, 3, CLEAR);
        let top = solid(4, 4, [10, 20, 30, 255]);
        draw_over(&mut base, &top, -2, -3, 1.0);
        assert_eq!(base.pixel(1, 0), Some([10, 20, 30, 255]));
        assert_eq!(base.pixel(2, 0), Some(CLEAR));
        draw_over(&mut base, &top, 5, 5, 1.0);
        draw_over(&mut base, &top, i64::MIN, i64::MAX, 1.0);
    }

    #[test]
    fn half_opacity_blends() {
        let mut base = solid(1, 1, [0, 0, 0, 255]);
        draw_over(&mut base, &solid(1, 1, [255, 255, 255, 255]), 0, 0, 0.5);
        let [red, _, _, alpha] = base.pixel(0, 0).unwrap();
        assert!((127..=128).contains(&red));
        assert_eq!(alpha, 255);
    }

    #[test]
    fn flattening_fills_transparency() {
        let mut pixels = solid(2, 1, [255, 0, 0, 255]);
        pixels.data[7] = 0;
        let flat = flatten(&pixels, WHITE);
        assert_eq!(flat.pixel(0, 0), Some([255, 0, 0, 255]));
        assert_eq!(flat.pixel(1, 0), Some(WHITE));
    }
}
