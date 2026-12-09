//! Gaussian blur, approximated by three box blurs per direction, and unsharp-mask sharpening
//! (`blur.ts`). Colours are premultiplied by alpha while blurring, so edges next to transparent
//! pixels keep their colour instead of darkening.
//!
//! The browser keeps lines in `Float32Array`s and writes the horizontal pass back into the
//! image's bytes before the vertical pass, rounding there; the port does the same.

use super::colour::{clamped, js_round};
use crate::pixels::Pixels;

const PASSES: usize = 3;

/// Box radii whose three passes approximate a Gaussian with this standard deviation
/// (`boxRadii`, rounded).
fn box_radii(sigma: f64) -> [usize; PASSES] {
    let passes = PASSES as f64;
    let ideal = ((12.0 * sigma * sigma) / passes + 1.0).sqrt();
    let mut lower = ideal.floor();
    if lower % 2.0 == 0.0 {
        lower -= 1.0;
    }
    let upper = lower + 2.0;
    let lower_count = js_round(
        (12.0 * sigma * sigma - passes * lower * lower - 4.0 * passes * lower - 3.0 * passes)
            / (-4.0 * lower - 4.0),
    );
    let mut radii = [0; PASSES];
    for (pass, radius) in radii.iter_mut().enumerate() {
        let width = if (pass as f64) < lower_count {
            lower
        } else {
            upper
        };
        *radius = js_round(((width - 1.0) / 2.0).max(0.0)) as usize;
    }
    radii
}

/// Box-blurs `length` RGBA values from `from` into `to`, repeating edge values past the ends
/// (`boxLine`).
fn box_line(from: &[f32], to: &mut [f32], length: usize, radius: usize) {
    if radius == 0 {
        to[..length * 4].copy_from_slice(&from[..length * 4]);
        return;
    }
    let width = (radius * 2 + 1) as f64;
    let last = length.saturating_sub(1);
    for channel in 0..4 {
        // Indices below 0 arrive as 0 through `saturating_sub`; indices past the end are
        // clamped here.
        let at = |index: usize| f64::from(from[index.min(last) * 4 + channel]);
        let mut sum = 0.0;
        for offset in 0..=radius * 2 {
            sum += at(offset.saturating_sub(radius));
        }
        for index in 0..length {
            to[index * 4 + channel] = (sum / width) as f32;
            sum += at(index + radius + 1) - at(index.saturating_sub(radius));
        }
    }
}

/// Runs every pass over a line, leaving the result in `line` (`blurLine`).
fn blur_line(line: &mut [f32], scratch: &mut [f32], length: usize, radii: &[usize]) {
    let mut in_line = true;
    for &radius in radii {
        if in_line {
            box_line(line, scratch, length, radius);
        } else {
            box_line(scratch, line, length, radius);
        }
        in_line = !in_line;
    }
    if !in_line {
        line[..length * 4].copy_from_slice(&scratch[..length * 4]);
    }
}

/// Blurs with a Gaussian of standard deviation `sigma` in pixels (`gaussianBlur`).
pub(crate) fn gaussian_blur(pixels: &Pixels, sigma: f64) -> Pixels {
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    let mut data = pixels.data.clone();
    if sigma.is_nan() || sigma <= 0.0 {
        return Pixels {
            width: pixels.width,
            height: pixels.height,
            data,
        };
    }
    let radii = box_radii(sigma);
    let longest = width.max(height);
    let mut line = vec![0f32; longest * 4];
    let mut scratch = vec![0f32; longest * 4];

    for y in 0..height {
        let row = y * width * 4;
        for x in 0..width {
            let at = row + x * 4;
            let alpha = f64::from(data[at + 3]) / 255.0;
            line[x * 4] = (f64::from(data[at]) * alpha) as f32;
            line[x * 4 + 1] = (f64::from(data[at + 1]) * alpha) as f32;
            line[x * 4 + 2] = (f64::from(data[at + 2]) * alpha) as f32;
            line[x * 4 + 3] = f32::from(data[at + 3]);
        }
        blur_line(&mut line, &mut scratch, width, &radii);
        for (target, value) in data[row..row + width * 4].iter_mut().zip(&line) {
            *target = clamped(f64::from(*value));
        }
    }
    for x in 0..width {
        for y in 0..height {
            let at = (y * width + x) * 4;
            for channel in 0..4 {
                line[y * 4 + channel] = f32::from(data[at + channel]);
            }
        }
        blur_line(&mut line, &mut scratch, height, &radii);
        for y in 0..height {
            let at = (y * width + x) * 4;
            let alpha = line[y * 4 + 3];
            let scale = if alpha > 0.0 {
                255.0 / f64::from(alpha)
            } else {
                0.0
            };
            data[at] = clamped(f64::from(line[y * 4]) * scale);
            data[at + 1] = clamped(f64::from(line[y * 4 + 1]) * scale);
            data[at + 2] = clamped(f64::from(line[y * 4 + 2]) * scale);
            data[at + 3] = clamped(f64::from(alpha));
        }
    }
    Pixels {
        width: pixels.width,
        height: pixels.height,
        data,
    }
}

/// Unsharp mask: adds `amount` times the difference between the image and its blur
/// (`sharpen`).
pub(crate) fn sharpen(pixels: &Pixels, sigma: f64, amount: f64) -> Pixels {
    let blurred = gaussian_blur(pixels, sigma);
    let mut data = Vec::with_capacity(pixels.data.len());
    for (pixel, soft) in pixels
        .data
        .as_chunks::<4>()
        .0
        .iter()
        .zip(blurred.data.as_chunks::<4>().0.iter())
    {
        for channel in 0..3 {
            let value = f64::from(pixel[channel]);
            data.push(clamped(value + (value - f64::from(soft[channel])) * amount));
        }
        data.push(pixel[3]);
    }
    Pixels {
        width: pixels.width,
        height: pixels.height,
        data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(values: &[[u8; 4]]) -> Pixels {
        Pixels::new(values.len() as u32, 1, values.concat()).unwrap()
    }

    #[test]
    fn radii_match_the_browser() {
        // sigma 1: ideal sqrt(5) = 2.24, lower 1, upper 3, lowerCount round(-12 / -8) = 2.
        assert_eq!(box_radii(1.0), [0, 0, 1]);
        // sigma 2: ideal sqrt(17) = 4.12, lower 3, upper 5, lowerCount round(-24 / -16) = 2.
        assert_eq!(box_radii(2.0), [1, 1, 2]);
        // sigma 0.5: ideal sqrt(2) = 1.41, lower 1, lowerCount round(-21 / -8) = 3.
        assert_eq!(box_radii(0.5), [0, 0, 0]);
        // sigma 3: ideal sqrt(37) = 6.08, lower 5, upper 7, lowerCount round(-36 / -24) = 2.
        assert_eq!(box_radii(3.0), [2, 2, 3]);
    }

    #[test]
    fn a_flat_image_stays_flat() {
        let flat = Pixels::new(5, 4, [10, 120, 230, 255].repeat(20)).unwrap();
        assert_eq!(gaussian_blur(&flat, 3.0), flat);
        assert_eq!(gaussian_blur(&flat, 0.0), flat);
    }

    #[test]
    fn a_box_pass_averages_neighbours() {
        // One pass of radius 1 over 0, 90, 0 with repeated edges.
        let from = [
            0.0, 0.0, 0.0, 255.0, 90.0, 0.0, 0.0, 255.0, 0.0, 0.0, 0.0, 255.0,
        ];
        let mut to = [0f32; 12];
        box_line(&from, &mut to, 3, 1);
        let rounded: Vec<u8> = to.iter().map(|value| clamped(f64::from(*value))).collect();
        assert_eq!(rounded, [30, 0, 0, 255, 30, 0, 0, 255, 30, 0, 0, 255]);
    }

    #[test]
    fn a_spike_spreads_symmetrically() {
        let mut values = vec![[0, 0, 0, 255]; 9];
        values[4] = [255, 255, 255, 255];
        let blurred = gaussian_blur(&row(&values), 2.0);
        let reds: Vec<u8> = blurred
            .data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|pixel| pixel[0])
            .collect();
        // Passes of radius 1, 1 and 2 give the weights 1 3 6 8 9 8 6 3 1 over 45.
        assert_eq!(reds, [6, 17, 34, 45, 51, 45, 34, 17, 6]);
        assert!(
            blurred
                .data
                .as_chunks::<4>()
                .0
                .iter()
                .all(|pixel| pixel[3] == 255)
        );
    }

    #[test]
    fn transparent_neighbours_do_not_darken_edges() {
        // Radius 1 at the first pixel: red (200 + 200 + 0) / 3 = 133, alpha 170; 133 * 255 /
        // 170 = 199.5, which rounds to 200. Without premultiplying the red would be 133.
        let blurred = gaussian_blur(&row(&[[200, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]), 1.0);
        assert_eq!(&blurred.data[..4], [200, 0, 0, 170]);
    }

    #[test]
    fn sharpening_adds_the_detail_back() {
        let mut values = vec![[100, 100, 100, 255]; 9];
        values[4] = [130, 130, 130, 255];
        let sharp = sharpen(&row(&values), 1.0, 1.0);
        // The blur is 110 at the spike and beside it: 130 + 20 and 100 - 10.
        assert_eq!(sharp.pixel(4, 0).unwrap(), [150, 150, 150, 255]);
        assert_eq!(sharp.pixel(3, 0).unwrap(), [90, 90, 90, 255]);
        // Far from the spike nothing changes.
        assert_eq!(sharp.pixel(0, 0).unwrap(), [100, 100, 100, 255]);
    }
}
