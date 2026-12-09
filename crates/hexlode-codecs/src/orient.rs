//! Turns pixels upright according to an EXIF orientation.

use crate::types::Image;

/// Returns the image with the EXIF `orientation` (1 to 8) applied, so it displays upright with
/// orientation 1. Orientations 5 to 8 swap the width and height. Any other value, and an image
/// whose pixel buffer does not match its size, is returned unchanged.
pub fn apply(image: Image, orientation: u16) -> Image {
    if !(2..=8).contains(&orientation)
        || Image::expected_len(image.width, image.height) != Some(image.pixels.len())
    {
        return image;
    }
    let width = image.width as usize;
    let height = image.height as usize;
    let swaps = orientation >= 5;
    let (out_width, out_height) = if swaps {
        (height, width)
    } else {
        (width, height)
    };
    let mut pixels = vec![0; image.pixels.len()];
    for y in 0..out_height {
        for x in 0..out_width {
            let (source_x, source_y) = match orientation {
                2 => (width - 1 - x, y),
                3 => (width - 1 - x, height - 1 - y),
                4 => (x, height - 1 - y),
                5 => (y, x),
                6 => (y, height - 1 - x),
                7 => (width - 1 - y, height - 1 - x),
                _ => (width - 1 - y, x),
            };
            let from = (source_y * width + source_x) * 4;
            let to = (y * out_width + x) * 4;
            pixels[to..to + 4].copy_from_slice(&image.pixels[from..from + 4]);
        }
    }
    Image {
        width: out_width as u32,
        height: out_height as u32,
        pixels,
    }
}

#[cfg(test)]
mod tests {
    use super::apply;
    use crate::types::Image;

    /// A 3×2 image whose pixels are numbered 0 to 5 in their red channel.
    fn numbered() -> Image {
        Image {
            width: 3,
            height: 2,
            pixels: (0..6u8).flat_map(|value| [value, 0, 0, 255]).collect(),
        }
    }

    fn reds(image: &Image) -> Vec<u8> {
        image
            .pixels
            .as_chunks::<4>()
            .0
            .iter()
            .map(|pixel| pixel[0])
            .collect()
    }

    #[test]
    fn every_orientation_moves_pixels_like_the_web_app() {
        // Source rows: [0 1 2] [3 4 5].
        let cases: [(u16, u32, u32, [u8; 6]); 8] = [
            (1, 3, 2, [0, 1, 2, 3, 4, 5]),
            (2, 3, 2, [2, 1, 0, 5, 4, 3]),
            (3, 3, 2, [5, 4, 3, 2, 1, 0]),
            (4, 3, 2, [3, 4, 5, 0, 1, 2]),
            (5, 2, 3, [0, 3, 1, 4, 2, 5]),
            (6, 2, 3, [3, 0, 4, 1, 5, 2]),
            (7, 2, 3, [5, 2, 4, 1, 3, 0]),
            (8, 2, 3, [2, 5, 1, 4, 0, 3]),
        ];
        for (orientation, width, height, expected) in cases {
            let turned = apply(numbered(), orientation);
            assert_eq!(
                (turned.width, turned.height),
                (width, height),
                "{orientation}"
            );
            assert_eq!(reds(&turned), expected, "orientation {orientation}");
        }
    }

    #[test]
    fn a_buffer_of_the_wrong_size_is_left_alone() {
        let image = Image {
            width: 4,
            height: 4,
            pixels: vec![1; 8],
        };
        assert_eq!(apply(image.clone(), 6), image);
    }
}
