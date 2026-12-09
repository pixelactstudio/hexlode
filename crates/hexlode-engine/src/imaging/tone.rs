//! Colour and tone changes that map each pixel on its own: Adjust and Filters (`tone.ts`).
//! Alpha is kept.

use hexlode_format::catalogue::AdjustSettings;
use hexlode_format::catalogue::colour::FilterLook;

use super::colour::{Rgba, clamped, js_round, luma_of};
use crate::pixels::Pixels;

fn to_linear(value: f64) -> f64 {
    let v = value / 255.0;
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn to_stored(linear: f64) -> f64 {
    let v = if linear <= 0.003_130_8 {
        linear * 12.92
    } else {
        1.055 * linear.powf(1.0 / 2.4) - 0.055
    };
    v * 255.0
}

fn clamp_level(value: f64) -> f64 {
    value.clamp(0.0, 255.0)
}

/// One lookup table for exposure, brightness and contrast, in that order (`levelTable`).
fn level_table(adjustments: &AdjustSettings) -> [u8; 256] {
    let gain = 2f64.powf(adjustments.exposure);
    let shift = (adjustments.brightness / 100.0) * 128.0;
    let spread = 1.0 + adjustments.contrast / 100.0;
    let mut table = [0u8; 256];
    for (level, entry) in table.iter_mut().enumerate() {
        let level = level as f64;
        let mut value = if adjustments.exposure == 0.0 {
            level
        } else {
            to_stored((to_linear(level) * gain).min(1.0))
        };
        value = clamp_level(value + shift);
        value = (value - 128.0) * spread + 128.0;
        *entry = clamped(js_round(clamp_level(value)));
    }
    table
}

/// Whether the settings change nothing (`isNeutral`).
pub(crate) fn is_neutral(adjustments: &AdjustSettings) -> bool {
    adjustments.brightness == 0.0
        && adjustments.contrast == 0.0
        && adjustments.saturation == 0.0
        && adjustments.exposure == 0.0
}

/// Applies exposure, brightness, contrast and then saturation (`adjustTone`).
pub(crate) fn adjust_tone(pixels: &Pixels, adjustments: &AdjustSettings) -> Pixels {
    let table = level_table(adjustments);
    let colour_scale = 1.0 + adjustments.saturation / 100.0;
    let scales = colour_scale - 1.0 != 0.0;
    let mut data = Vec::with_capacity(pixels.data.len());
    for pixel in pixels.data.as_chunks::<4>().0 {
        let red = table[usize::from(pixel[0])];
        let green = table[usize::from(pixel[1])];
        let blue = table[usize::from(pixel[2])];
        if scales {
            let (r, g, b) = (f64::from(red), f64::from(green), f64::from(blue));
            let luma = luma_of(r, g, b);
            data.push(clamped(luma + (r - luma) * colour_scale));
            data.push(clamped(luma + (g - luma) * colour_scale));
            data.push(clamped(luma + (b - luma) * colour_scale));
        } else {
            data.extend_from_slice(&[red, green, blue]);
        }
        data.push(pixel[3]);
    }
    Pixels {
        width: pixels.width,
        height: pixels.height,
        data,
    }
}

/// The classic sepia matrix.
const SEPIA: [[f64; 3]; 3] = [
    [0.393, 0.769, 0.189],
    [0.349, 0.686, 0.168],
    [0.272, 0.534, 0.131],
];

/// Grayscale, sepia, duotone or invert, mixed with the original by `strength` (0 to 100)
/// (`applyFilter`). Duotone maps dark levels to `shadows` and light levels to `highlights`.
pub(crate) fn apply_filter(
    pixels: &Pixels,
    filter: FilterLook,
    strength: f64,
    shadows: Rgba,
    highlights: Rgba,
) -> Pixels {
    let mix = strength / 100.0;
    let mut data = Vec::with_capacity(pixels.data.len());
    for pixel in pixels.data.as_chunks::<4>().0 {
        let red = f64::from(pixel[0]);
        let green = f64::from(pixel[1]);
        let blue = f64::from(pixel[2]);
        let filtered: [f64; 3] = match filter {
            FilterLook::Grayscale => {
                let luma = luma_of(red, green, blue);
                [luma, luma, luma]
            }
            FilterLook::Sepia => SEPIA.map(|[r, g, b]| r * red + g * green + b * blue),
            FilterLook::Duotone => {
                let t = luma_of(red, green, blue) / 255.0;
                let channel = |index: usize| {
                    let low = f64::from(shadows[index]);
                    low + (f64::from(highlights[index]) - low) * t
                };
                [channel(0), channel(1), channel(2)]
            }
            FilterLook::Invert => [255.0 - red, 255.0 - green, 255.0 - blue],
        };
        data.push(clamped(red + (filtered[0] - red) * mix));
        data.push(clamped(green + (filtered[1] - green) * mix));
        data.push(clamped(blue + (filtered[2] - blue) * mix));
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

    fn one(rgba: Rgba) -> Pixels {
        Pixels::new(1, 1, rgba.to_vec()).unwrap()
    }

    fn adjust(brightness: f64, contrast: f64, saturation: f64, exposure: f64) -> AdjustSettings {
        AdjustSettings {
            brightness,
            contrast,
            saturation,
            exposure,
        }
    }

    #[test]
    fn neutral_settings_are_detected() {
        assert!(is_neutral(&adjust(0.0, 0.0, 0.0, 0.0)));
        assert!(!is_neutral(&adjust(0.0, 0.0, 0.0, 0.5)));
    }

    #[test]
    fn brightness_shifts_levels() {
        // 50 brightness adds 64 to every level.
        let result = adjust_tone(&one([100, 0, 250, 77]), &adjust(50.0, 0.0, 0.0, 0.0));
        assert_eq!(result.data, [164, 64, 255, 77]);
    }

    #[test]
    fn contrast_scales_around_the_middle() {
        // 100 contrast doubles the distance from 128: 100 -> 72, 150 -> 172.
        let result = adjust_tone(&one([100, 150, 128, 255]), &adjust(0.0, 100.0, 0.0, 0.0));
        assert_eq!(result.data, [72, 172, 128, 255]);
        // -100 contrast leaves flat grey.
        let flat = adjust_tone(&one([0, 255, 30, 255]), &adjust(0.0, -100.0, 0.0, 0.0));
        assert_eq!(flat.data, [128, 128, 128, 255]);
    }

    #[test]
    fn exposure_doubles_linear_light() {
        // Level 128 is 0.2159 linear; doubled, 0.4317 is stored as 175.6, so 176. Level 255
        // stays at the top.
        let result = adjust_tone(&one([128, 0, 255, 255]), &adjust(0.0, 0.0, 0.0, 1.0));
        assert_eq!(result.data, [176, 0, 255, 255]);
    }

    #[test]
    fn saturation_moves_colours_from_luma() {
        // -100 saturation leaves the luma: 0.2126 * 255 = 54.2, stored as 54.
        let grey = adjust_tone(&one([255, 0, 0, 255]), &adjust(0.0, 0.0, -100.0, 0.0));
        assert_eq!(grey.data, [54, 54, 54, 255]);
    }

    #[test]
    fn filters_mix_by_strength() {
        let red = one([255, 0, 0, 255]);
        let black = [0, 0, 0, 255];
        let grey = apply_filter(&red, FilterLook::Grayscale, 100.0, black, black);
        assert_eq!(grey.data, [54, 54, 54, 255]);
        let half = apply_filter(&red, FilterLook::Invert, 50.0, black, black);
        // 255 + (0 - 255) * 0.5 = 127.5 rounds to 128 (even); 0 + 255 * 0.5 = 127.5 too.
        assert_eq!(half.data, [128, 128, 128, 255]);
        let sepia = apply_filter(
            &one([100, 100, 100, 9]),
            FilterLook::Sepia,
            100.0,
            black,
            black,
        );
        // 135.1, 120.3, 93.7.
        assert_eq!(sepia.data, [135, 120, 94, 9]);
        let duotone = apply_filter(
            &one([255, 255, 255, 255]),
            FilterLook::Duotone,
            100.0,
            [10, 20, 30, 255],
            [200, 100, 50, 255],
        );
        assert_eq!(duotone.data, [200, 100, 50, 255]);
    }
}
