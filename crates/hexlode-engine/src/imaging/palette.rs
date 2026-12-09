//! The main colours of an image by median cut: start with one box holding every colour, split
//! the box with the widest channel range at its median, and average each box at the end
//! (`palette.ts`).

use super::colour::{hex_of, js_round};
use crate::pixels::Pixels;

/// At most this many pixels are read, spread evenly over the image.
const SAMPLE_PIXELS: f64 = 16_384.0;
/// Pixels less opaque than this are left out.
const MIN_ALPHA: u8 = 128;

/// A main colour.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct PaletteColour {
    /// `#rrggbb`.
    pub hex: String,
    /// Share of the counted pixels, rounded to four decimals.
    pub share: f64,
}

type Colour = [u8; 3];

fn sample(pixels: &Pixels) -> Vec<Colour> {
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    let area = (width * height) as f64;
    let step = ((area / SAMPLE_PIXELS).sqrt().ceil() as usize).max(1);
    let mut colours = Vec::new();
    for y in (0..height).step_by(step) {
        for x in (0..width).step_by(step) {
            let at = (y * width + x) * 4;
            if pixels.data[at + 3] >= MIN_ALPHA {
                colours.push([pixels.data[at], pixels.data[at + 1], pixels.data[at + 2]]);
            }
        }
    }
    colours
}

/// The channel with the widest range, and that range; the first channel wins ties.
fn widest_channel(colours: &[Colour]) -> (usize, i32) {
    let mut best = (0, -1);
    for channel in 0..3 {
        let low = colours
            .iter()
            .map(|colour| colour[channel])
            .min()
            .unwrap_or(255);
        let high = colours
            .iter()
            .map(|colour| colour[channel])
            .max()
            .unwrap_or(0);
        let range = i32::from(high) - i32::from(low);
        if range > best.1 {
            best = (channel, range);
        }
    }
    best
}

/// Splits at the median, moved to the nearest change of value so equal colours stay together.
fn split(mut colours: Vec<Colour>, channel: usize) -> (Vec<Colour>, Vec<Colour>) {
    colours.sort_by_key(|colour| colour[channel]);
    let end = colours.len();
    let same = |index: usize| colours[index - 1][channel] == colours[index][channel];
    let middle = end / 2;
    let mut below = middle;
    while below > 0 && same(below) {
        below -= 1;
    }
    let mut above = middle;
    while above < end && same(above) {
        above += 1;
    }
    // The box has a range, so at least one side has a change of value.
    let at = if below == 0 {
        above
    } else if above == end || middle - below <= above - middle {
        below
    } else {
        above
    };
    let second = colours.split_off(at);
    (colours, second)
}

/// Up to `count` main colours, most common first (`extractPalette`).
pub(crate) fn extract_palette(pixels: &Pixels, count: usize) -> Vec<PaletteColour> {
    let colours = sample(pixels);
    if colours.is_empty() {
        return Vec::new();
    }
    let total = colours.len();
    let mut boxes: Vec<Vec<Colour>> = vec![colours];
    while boxes.len() < count {
        let mut target = None;
        let mut widest = 0.0;
        for (index, colours) in boxes.iter().enumerate() {
            let (_, range) = widest_channel(colours);
            // Weigh by size so a few stray pixels do not take a colour from a large area.
            let score = f64::from(range) * (colours.len() as f64).sqrt();
            if range > 0 && score > widest {
                widest = score;
                target = Some(index);
            }
        }
        let Some(target) = target else { break };
        let chosen = boxes.remove(target);
        let (channel, _) = widest_channel(&chosen);
        let (first, second) = split(chosen, channel);
        boxes.insert(target, second);
        boxes.insert(target, first);
    }
    let mut shares: Vec<(String, usize)> = Vec::new();
    for colours in &boxes {
        let length = colours.len() as f64;
        let average = |channel: usize| {
            colours
                .iter()
                .map(|colour| f64::from(colour[channel]))
                .sum::<f64>()
                / length
        };
        let hex = hex_of(average(0), average(1), average(2));
        match shares.iter_mut().find(|(known, _)| *known == hex) {
            Some((_, size)) => *size += colours.len(),
            None => shares.push((hex, colours.len())),
        }
    }
    let mut palette: Vec<PaletteColour> = shares
        .into_iter()
        .map(|(hex, size)| PaletteColour {
            hex,
            share: js_round((size as f64 / total as f64) * 10_000.0) / 10_000.0,
        })
        .collect();
    palette.sort_by(|a, b| b.share.total_cmp(&a.share).then_with(|| a.hex.cmp(&b.hex)));
    palette
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(width: u32, height: u32, colour_at: impl Fn(u32, u32) -> [u8; 4]) -> Pixels {
        let mut data = Vec::new();
        for y in 0..height {
            for x in 0..width {
                data.extend_from_slice(&colour_at(x, y));
            }
        }
        Pixels::new(width, height, data).unwrap()
    }

    fn summary(palette: &[PaletteColour]) -> Vec<(&str, f64)> {
        palette
            .iter()
            .map(|colour| (colour.hex.as_str(), colour.share))
            .collect()
    }

    #[test]
    fn halves_give_two_colours_in_equal_shares() {
        let halves = image(4, 2, |x, _| {
            if x < 2 {
                [255, 0, 0, 255]
            } else {
                [0, 0, 255, 255]
            }
        });
        assert_eq!(
            summary(&extract_palette(&halves, 6)),
            [("#0000ff", 0.5), ("#ff0000", 0.5)]
        );
    }

    #[test]
    fn one_colour_averages_the_image() {
        let halves = image(4, 2, |x, _| {
            if x < 2 {
                [255, 0, 0, 255]
            } else {
                [0, 0, 255, 255]
            }
        });
        assert_eq!(summary(&extract_palette(&halves, 1)), [("#800080", 1.0)]);
    }

    #[test]
    fn larger_areas_come_first_and_clear_pixels_are_left_out() {
        let pixels = image(4, 1, |x, _| match x {
            0 => [0, 0, 0, 0],
            1 => [10, 10, 10, 255],
            _ => [200, 200, 200, 255],
        });
        assert_eq!(
            summary(&extract_palette(&pixels, 4)),
            [("#c8c8c8", 0.6667), ("#0a0a0a", 0.3333)]
        );
        let clear = image(2, 2, |_, _| [5, 5, 5, 127]);
        assert_eq!(extract_palette(&clear, 4), [] as [PaletteColour; 0]);
    }

    #[test]
    fn splits_keep_equal_values_together() {
        let (first, second) = split(vec![[3, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0]], 0);
        assert_eq!(first, [[1, 0, 0]; 3]);
        assert_eq!(second, [[3, 0, 0]]);
    }

    #[test]
    fn large_images_are_sampled() {
        // 256 by 256 is 65,536 pixels: every second pixel in each direction is read.
        let pixels = image(256, 256, |x, _| {
            if x % 2 == 0 {
                [0, 0, 0, 255]
            } else {
                [255, 255, 255, 255]
            }
        });
        assert_eq!(sample(&pixels).len(), 16_384);
        assert_eq!(summary(&extract_palette(&pixels, 2)), [("#000000", 1.0)]);
    }
}
