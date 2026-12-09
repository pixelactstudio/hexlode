//! Building images from parts: blank canvases, placing one image over another, replacing
//! transparency and rounding corners (`compose.ts`).

use super::colour::{Rgba, clamped};
use crate::error::{NodeError, codes};
use crate::pixels::Pixels;

/// A `width` by `height` image filled with one colour (`canvas`). The caller checks the size
/// against the item limits first.
pub(crate) fn canvas(width: u32, height: u32, colour: Rgba) -> Result<Pixels, NodeError> {
    let count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| NodeError::new(codes::INVALID_DIMENSIONS, "The image is too large."))?;
    Pixels::new(width, height, colour.repeat(count))
        .ok_or_else(|| NodeError::new(codes::INVALID_DIMENSIONS, "The image has no pixels."))
}

/// Blends one pixel over another with source-over compositing, in place (`blendAt`). `alpha`
/// may be fractional, as watermark opacity and corner coverage make it.
fn blend_at(target: &mut [u8], red: u8, green: u8, blue: u8, alpha: f64) {
    if alpha.is_nan() || alpha <= 0.0 {
        return;
    }
    if alpha >= 255.0 {
        target[..4].copy_from_slice(&[red, green, blue, 255]);
        return;
    }
    let a = alpha / 255.0;
    let below = f64::from(target[3]) / 255.0;
    let out = a + below * (1.0 - a);
    if out <= 0.0 {
        return;
    }
    let mix =
        |top: u8, bottom: u8| (f64::from(top) * a + f64::from(bottom) * below * (1.0 - a)) / out;
    target[0] = clamped(mix(red, target[0]));
    target[1] = clamped(mix(green, target[1]));
    target[2] = clamped(mix(blue, target[2]));
    target[3] = clamped(out * 255.0);
}

/// Draws `top` over `base` with its top left corner at `(x, y)`, clipped to `base`, scaling
/// `top`'s alpha by `opacity` (`drawOver`).
pub(crate) fn draw_over(base: &mut Pixels, top: &Pixels, x: i64, y: i64, opacity: f64) {
    let (base_width, base_height) = (i64::from(base.width), i64::from(base.height));
    let (top_width, top_height) = (i64::from(top.width), i64::from(top.height));
    let left = x.max(0);
    let right = base_width.min(x + top_width);
    let upper = y.max(0);
    let lower = base_height.min(y + top_height);
    for row in upper..lower {
        for column in left..right {
            // Inside both images, so every index is in range and not negative.
            let from = (((row - y) * top_width + (column - x)) * 4) as usize;
            let at = ((row * base_width + column) * 4) as usize;
            let alpha = f64::from(top.data[from + 3]) * opacity;
            let [red, green, blue] = [top.data[from], top.data[from + 1], top.data[from + 2]];
            blend_at(&mut base.data[at..at + 4], red, green, blue, alpha);
        }
    }
}

/// The image over a solid colour, fully opaque when the colour is (`flatten`).
pub(crate) fn flatten(pixels: &Pixels, colour: Rgba) -> Result<Pixels, NodeError> {
    let mut base = canvas(pixels.width, pixels.height, colour)?;
    draw_over(&mut base, pixels, 0, 0, 1.0);
    Ok(base)
}

/// Rounds the corners with radius `radius`, smoothing the arc by how much of each pixel it
/// covers. Outside the arc, pixels become `fill`, or transparent when `fill` is `None`
/// (`roundCorners`).
pub(crate) fn round_corners(pixels: &Pixels, radius: f64, fill: Option<Rgba>) -> Pixels {
    let mut result = pixels.clone();
    let (width, height) = (f64::from(pixels.width), f64::from(pixels.height));
    let r = radius.min(width / 2.0).min(height / 2.0);
    if r.is_nan() || r <= 0.0 {
        return result;
    }
    // r is at most half of each side, so the span fits inside the image.
    let span = r.ceil() as u32;
    let right = pixels.width - span;
    let bottom = pixels.height - span;
    let corners = [
        (0, 0, r, r),
        (right, 0, width - r, r),
        (0, bottom, r, height - r),
        (right, bottom, width - r, height - r),
    ];
    let row = pixels.width as usize * 4;
    for (x0, y0, cx, cy) in corners {
        // The browser picks the arc's side from whether the corner starts at 0.
        let x_sign = if x0 == 0 { -1.0 } else { 1.0 };
        let y_sign = if y0 == 0 { -1.0 } else { 1.0 };
        for y in y0..y0 + span {
            for x in x0..x0 + span {
                let dx = f64::from(x) + 0.5 - cx;
                let dy = f64::from(y) + 0.5 - cy;
                if dx * x_sign <= 0.0 || dy * y_sign <= 0.0 {
                    continue;
                }
                let coverage = (r - dx.hypot(dy) + 0.5).clamp(0.0, 1.0);
                if coverage >= 1.0 {
                    continue;
                }
                let at = y as usize * row + x as usize * 4;
                let pixel = &mut result.data[at..at + 4];
                match fill {
                    None => pixel[3] = clamped(f64::from(pixel[3]) * coverage),
                    Some(fill) => {
                        let [red, green, blue, alpha] = [pixel[0], pixel[1], pixel[2], pixel[3]];
                        pixel.copy_from_slice(&fill);
                        blend_at(pixel, red, green, blue, f64::from(alpha) * coverage);
                    }
                }
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvases_fill_every_pixel() {
        let filled = canvas(2, 3, [1, 2, 3, 4]).unwrap();
        assert_eq!(filled.data, [1, 2, 3, 4].repeat(6));
    }

    #[test]
    fn opaque_pixels_replace_and_clear_ones_leave() {
        let mut base = canvas(3, 1, [0, 0, 0, 255]).unwrap();
        let top = Pixels::new(2, 1, vec![255, 0, 0, 255, 0, 255, 0, 0]).unwrap();
        draw_over(&mut base, &top, 1, 0, 1.0);
        assert_eq!(base.data, [0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255]);
    }

    #[test]
    fn half_opacity_blends() {
        let mut base = canvas(1, 1, [0, 0, 255, 255]).unwrap();
        let top = Pixels::new(1, 1, vec![255, 0, 0, 255]).unwrap();
        draw_over(&mut base, &top, 0, 0, 0.5);
        // a = 0.5, out = 1: red 127.5 rounds to 128 (even), blue 127.5 too.
        assert_eq!(base.data, [128, 0, 128, 255]);
    }

    #[test]
    fn blending_over_transparency_keeps_the_colour() {
        let mut base = canvas(1, 1, [0, 0, 0, 0]).unwrap();
        let top = Pixels::new(1, 1, vec![200, 100, 50, 128]).unwrap();
        draw_over(&mut base, &top, 0, 0, 1.0);
        assert_eq!(base.data, [200, 100, 50, 128]);
    }

    #[test]
    fn drawing_is_clipped_to_the_base() {
        let mut base = canvas(2, 2, [0, 0, 0, 255]).unwrap();
        let top = canvas(2, 2, [9, 9, 9, 255]).unwrap();
        draw_over(&mut base, &top, -1, 1, 1.0);
        assert_eq!(base.pixel(0, 1), Some([9, 9, 9, 255]));
        assert_eq!(base.pixel(1, 1), Some([0, 0, 0, 255]));
        assert_eq!(base.pixel(0, 0), Some([0, 0, 0, 255]));
    }

    #[test]
    fn flattening_fills_transparency() {
        let pixels = Pixels::new(2, 1, vec![10, 20, 30, 255, 99, 99, 99, 0]).unwrap();
        let flat = flatten(&pixels, [255, 255, 255, 255]).unwrap();
        assert_eq!(flat.data, [10, 20, 30, 255, 255, 255, 255, 255]);
    }

    #[test]
    fn corners_turn_transparent_or_take_the_fill() {
        let pixels = canvas(12, 12, [0, 0, 0, 255]).unwrap();
        let clear = round_corners(&pixels, 4.0, None);
        // The corner pixel's centre is 4.95 from the arc's centre: no coverage.
        assert_eq!(clear.pixel(0, 0), Some([0, 0, 0, 0]));
        assert_eq!(clear.pixel(11, 11), Some([0, 0, 0, 0]));
        // Pixels inside the arc and between the corners stay.
        assert_eq!(clear.pixel(3, 3), Some([0, 0, 0, 255]));
        assert_eq!(clear.pixel(6, 0), Some([0, 0, 0, 255]));
        let filled = round_corners(&pixels, 4.0, Some([255, 255, 255, 255]));
        assert_eq!(filled.pixel(0, 11), Some([255, 255, 255, 255]));
        assert_eq!(round_corners(&pixels, 0.0, None), pixels);
    }

    #[test]
    fn partly_covered_pixels_are_smoothed() {
        let pixels = canvas(12, 12, [0, 0, 0, 255]).unwrap();
        let clear = round_corners(&pixels, 4.0, None);
        // Pixel (1, 0): centre (1.5, 0.5), distance 4.30 from (4, 4), coverage 0.20, alpha 51.
        assert_eq!(clear.pixel(1, 0), Some([0, 0, 0, 51]));
    }
}
