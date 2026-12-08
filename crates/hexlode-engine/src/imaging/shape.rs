//! Changes to an image's outline: trimming borders and scaling pixel art (`shape.ts`).

use hexlode_format::catalogue::size::PixelArtMethod;

use crate::pixels::Pixels;

/// An area of an image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Area {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// The smallest area holding everything that differs from the top-left pixel by more than
/// `tolerance` (0 to 100). When that pixel is fully transparent, every pixel at most that
/// transparent counts as border. `None` when the whole image is border (`trimBounds`).
pub(crate) fn trim_bounds(pixels: &Pixels, tolerance: f64) -> Option<Area> {
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    let data = &pixels.data;
    let limit = (tolerance / 100.0) * 255.0;
    let reference = [data[0], data[1], data[2], data[3]];
    let transparent = reference[3] == 0;
    let near = |value: u8, wanted: u8| f64::from(value.abs_diff(wanted)) <= limit;
    let is_border = |at: usize| {
        if transparent {
            return f64::from(data[at + 3]) <= limit;
        }
        (0..4).all(|channel| near(data[at + channel], reference[channel]))
    };
    let row_is_border = |y: usize| (0..width).all(|x| is_border((y * width + x) * 4));
    let column_is_border = |x: usize, top: usize, bottom: usize| {
        (top..=bottom).all(|y| is_border((y * width + x) * 4))
    };
    let mut top = 0;
    while top < height && row_is_border(top) {
        top += 1;
    }
    if top == height {
        return None;
    }
    let mut bottom = height - 1;
    while bottom > top && row_is_border(bottom) {
        bottom -= 1;
    }
    let mut left = 0;
    while left < width && column_is_border(left, top, bottom) {
        left += 1;
    }
    let mut right = width - 1;
    while right > left && column_is_border(right, top, bottom) {
        right -= 1;
    }
    // Every value is below the image's own `u32` width or height.
    Some(Area {
        x: left as u32,
        y: top as u32,
        width: (right - left + 1) as u32,
        height: (bottom - top + 1) as u32,
    })
}

/// Grows an area by `padding` on every side, within the image (`padArea`).
pub(crate) fn pad_area(area: Area, padding: u32, width: u32, height: u32) -> Area {
    let x = area.x.saturating_sub(padding);
    let y = area.y.saturating_sub(padding);
    let right = u64::from(area.x) + u64::from(area.width) + u64::from(padding);
    let bottom = u64::from(area.y) + u64::from(area.height) + u64::from(padding);
    Area {
        x,
        y,
        width: right.min(u64::from(width)) as u32 - x,
        height: bottom.min(u64::from(height)) as u32 - y,
    }
}

/// The pixels as one word each, compared and copied whole like the browser's `Uint32Array`.
fn words(pixels: &Pixels) -> Vec<u32> {
    pixels
        .data
        .chunks_exact(4)
        .map(|pixel| u32::from_ne_bytes([pixel[0], pixel[1], pixel[2], pixel[3]]))
        .collect()
}

fn from_words(width: u32, height: u32, words: &[u32]) -> Pixels {
    Pixels {
        width,
        height,
        data: words.iter().flat_map(|word| word.to_ne_bytes()).collect(),
    }
}

/// Each pixel becomes a `scale` by `scale` block (`scaleNearest`).
fn scale_nearest(pixels: &Pixels, scale: u32) -> Pixels {
    let source = words(pixels);
    let (width, height) = (pixels.width * scale, pixels.height * scale);
    let mut target = Vec::with_capacity(width as usize * height as usize);
    for y in 0..height {
        let from = (y / scale) as usize * pixels.width as usize;
        for x in 0..width {
            target.push(source[from + (x / scale) as usize]);
        }
    }
    from_words(width, height, &target)
}

/// Scale2x and Scale3x (Andrea Mazzoleni): enlarge like nearest neighbour, but where two
/// neighbouring pixels of one colour meet on a diagonal, continue that colour into the corner.
/// Output pixels are always source colours, so edges stay sharp (`scaleSmooth`).
fn scale_smooth(pixels: &Pixels, scale: u32) -> Pixels {
    let (width, height) = (pixels.width as usize, pixels.height as usize);
    let source = words(pixels);
    let factor = scale as usize;
    let out_width = width * factor;
    let mut target = vec![0u32; out_width * height * factor];
    let at = |x: usize, dx: isize, y: usize, dy: isize| {
        let column = x.saturating_add_signed(dx).min(width - 1);
        let row = y.saturating_add_signed(dy).min(height - 1);
        source[row * width + column]
    };
    for y in 0..height {
        for x in 0..width {
            let a = at(x, -1, y, -1);
            let b = at(x, 0, y, -1);
            let c = at(x, 1, y, -1);
            let d = at(x, -1, y, 0);
            let e = at(x, 0, y, 0);
            let f = at(x, 1, y, 0);
            let g = at(x, -1, y, 1);
            let h = at(x, 0, y, 1);
            let i = at(x, 1, y, 1);
            let mut set = |column: usize, row: usize, value: u32| {
                target[(y * factor + row) * out_width + x * factor + column] = value;
            };
            if factor == 2 {
                set(0, 0, if d == b && b != f && d != h { d } else { e });
                set(1, 0, if b == f && b != d && f != h { f } else { e });
                set(0, 1, if d == h && d != b && h != f { d } else { e });
                set(1, 1, if h == f && d != h && b != f { f } else { e });
                continue;
            }
            let db = d == b && d != h && b != f;
            let bf = b == f && b != d && f != h;
            let dh = d == h && d != b && h != f;
            let hf = h == f && h != d && f != b;
            set(0, 0, if db { d } else { e });
            set(
                1,
                0,
                if (db && e != c) || (bf && e != a) {
                    b
                } else {
                    e
                },
            );
            set(2, 0, if bf { f } else { e });
            set(
                0,
                1,
                if (db && e != g) || (dh && e != a) {
                    d
                } else {
                    e
                },
            );
            set(1, 1, e);
            set(
                2,
                1,
                if (bf && e != i) || (hf && e != c) {
                    f
                } else {
                    e
                },
            );
            set(0, 2, if dh { d } else { e });
            set(
                1,
                2,
                if (dh && e != i) || (hf && e != g) {
                    h
                } else {
                    e
                },
            );
            set(2, 2, if hf { f } else { e });
        }
    }
    from_words(pixels.width * scale, pixels.height * scale, &target)
}

/// Enlarges pixel art 2, 3 or 4 times (`scalePixelArt`). Smooth 4x is Scale2x twice. The
/// caller checks that the result fits the item limits.
pub(crate) fn scale_pixel_art(pixels: &Pixels, scale: u32, method: PixelArtMethod) -> Pixels {
    match method {
        PixelArtMethod::Nearest => scale_nearest(pixels, scale),
        PixelArtMethod::Smooth if scale == 4 => scale_smooth(&scale_smooth(pixels, 2), 2),
        PixelArtMethod::Smooth => scale_smooth(pixels, scale),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: [u8; 4] = [255, 255, 255, 255];
    const K: [u8; 4] = [0, 0, 0, 255];

    fn image(width: u32, height: u32, pixels: &[[u8; 4]]) -> Pixels {
        Pixels::new(width, height, pixels.concat()).unwrap()
    }

    fn area(x: u32, y: u32, width: u32, height: u32) -> Area {
        Area {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn trims_to_what_differs_from_the_corner() {
        let mut pixels = vec![W; 20];
        pixels[6] = K; // (1, 1)
        pixels[13] = K; // (3, 2)
        assert_eq!(
            trim_bounds(&image(5, 4, &pixels), 0.0),
            Some(area(1, 1, 3, 2))
        );
        assert_eq!(trim_bounds(&image(5, 4, &[W; 20]), 0.0), None);
    }

    #[test]
    fn tolerance_counts_near_colours_as_border() {
        let mut pixels = vec![W; 9];
        pixels[4] = [240, 240, 240, 255];
        // 10% of 255 is 25.5, so a difference of 15 is border.
        assert_eq!(trim_bounds(&image(3, 3, &pixels), 10.0), None);
        assert_eq!(
            trim_bounds(&image(3, 3, &pixels), 5.0),
            Some(area(1, 1, 1, 1))
        );
    }

    #[test]
    fn transparent_corners_trim_by_alpha_only() {
        let clear = [9, 9, 9, 0];
        let mut pixels = vec![clear; 9];
        pixels[3] = [50, 60, 70, 0]; // another colour, still clear
        pixels[5] = [1, 2, 3, 200];
        assert_eq!(
            trim_bounds(&image(3, 3, &pixels), 0.0),
            Some(area(2, 1, 1, 1))
        );
    }

    #[test]
    fn padding_stays_inside_the_image() {
        assert_eq!(pad_area(area(1, 1, 3, 2), 1, 5, 4), area(0, 0, 5, 4));
        assert_eq!(pad_area(area(2, 2, 1, 1), 10, 5, 4), area(0, 0, 5, 4));
        assert_eq!(pad_area(area(2, 1, 1, 1), 0, 5, 4), area(2, 1, 1, 1));
    }

    #[test]
    fn nearest_makes_blocks() {
        let scaled = scale_pixel_art(&image(2, 1, &[W, K]), 3, PixelArtMethod::Nearest);
        assert_eq!((scaled.width, scaled.height), (6, 3));
        assert_eq!(scaled.data, [W, W, W, K, K, K].concat().repeat(3));
    }

    #[test]
    fn scale2x_rounds_diagonals() {
        // K K
        // K W: the white pixel's top-left corner continues the black diagonal.
        let scaled = scale_pixel_art(&image(2, 2, &[K, K, K, W]), 2, PixelArtMethod::Smooth);
        assert_eq!((scaled.width, scaled.height), (4, 4));
        // Pixel (1, 1) has b = K above, d = K left, f = W right (edge), h = W below (edge).
        assert_eq!(scaled.pixel(2, 2), Some(K));
        assert_eq!(scaled.pixel(3, 2), Some(W));
        assert_eq!(scaled.pixel(2, 3), Some(W));
        assert_eq!(scaled.pixel(3, 3), Some(W));
        // Black pixels stay black.
        assert_eq!(scaled.pixel(0, 0), Some(K));
    }

    #[test]
    fn scale3x_and_4x_sizes() {
        let pixels = image(2, 2, &[K, K, K, W]);
        let three = scale_pixel_art(&pixels, 3, PixelArtMethod::Smooth);
        assert_eq!((three.width, three.height), (6, 6));
        // The white pixel's block: its top-left corner takes the diagonal, its centre stays.
        assert_eq!(three.pixel(3, 3), Some(K));
        assert_eq!(three.pixel(4, 4), Some(W));
        let four = scale_pixel_art(&pixels, 4, PixelArtMethod::Smooth);
        assert_eq!((four.width, four.height), (8, 8));
        assert_eq!(four.pixel(7, 7), Some(W));
        assert_eq!(four.pixel(0, 0), Some(K));
    }
}
