//! The image a node receives and returns.

use alloc::vec::Vec;
use core::slice::{ChunksExact, ChunksExactMut};

use crate::codes;

/// RGBA8 pixels with straight alpha, row by row from the top left. The pixels always hold
/// exactly `width * height * 4` bytes, and the width and height are never 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

impl Image {
    /// An image of this size, or [`codes::BAD_IMAGE`] when `rgba` does not hold exactly
    /// `width * height * 4` bytes or a side is 0.
    pub fn new(width: u32, height: u32, rgba: Vec<u8>) -> Result<Self, i32> {
        let expected = (width as usize)
            .checked_mul(height as usize)
            .and_then(|pixels| pixels.checked_mul(4));
        if width == 0 || height == 0 || expected != Some(rgba.len()) {
            return Err(codes::BAD_IMAGE);
        }
        Ok(Self {
            width,
            height,
            rgba,
        })
    }

    /// Width in pixels.
    pub fn width(&self) -> u32 {
        self.width
    }

    /// Height in pixels.
    pub fn height(&self) -> u32 {
        self.height
    }

    /// The pixels, 4 bytes each.
    pub fn rgba(&self) -> &[u8] {
        &self.rgba
    }

    /// The pixels, 4 bytes each, to change in place.
    pub fn rgba_mut(&mut self) -> &mut [u8] {
        &mut self.rgba
    }

    /// Each pixel as `[r, g, b, a]`.
    pub fn pixels(&self) -> ChunksExact<'_, u8> {
        self.rgba.chunks_exact(4)
    }

    /// Each pixel as `[r, g, b, a]`, to change in place.
    pub fn pixels_mut(&mut self) -> ChunksExactMut<'_, u8> {
        self.rgba.chunks_exact_mut(4)
    }

    /// The width, the height and the pixels.
    pub fn into_parts(self) -> (u32, u32, Vec<u8>) {
        (self.width, self.height, self.rgba)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_image_holds_four_bytes_per_pixel() {
        let image = Image::new(2, 1, vec![1, 2, 3, 4, 5, 6, 7, 8]).expect("valid image");
        assert_eq!((image.width(), image.height()), (2, 1));
        assert_eq!(
            image.pixels().collect::<Vec<_>>(),
            vec![&[1, 2, 3, 4][..], &[5, 6, 7, 8]]
        );
        assert_eq!(image.into_parts(), (2, 1, vec![1, 2, 3, 4, 5, 6, 7, 8]));
    }

    #[test]
    fn rejects_pixels_that_do_not_match_the_size() {
        assert_eq!(Image::new(2, 1, vec![0; 7]), Err(codes::BAD_IMAGE));
        assert_eq!(Image::new(2, 1, vec![0; 9]), Err(codes::BAD_IMAGE));
        assert_eq!(Image::new(0, 1, Vec::new()), Err(codes::BAD_IMAGE));
        assert_eq!(Image::new(1, 0, Vec::new()), Err(codes::BAD_IMAGE));
        assert_eq!(
            Image::new(u32::MAX, u32::MAX, Vec::new()),
            Err(codes::BAD_IMAGE)
        );
    }

    #[test]
    fn pixels_change_in_place() {
        let mut image = Image::new(1, 2, vec![0, 0, 0, 255, 9, 9, 9, 128]).expect("valid image");
        for pixel in image.pixels_mut() {
            pixel[0] = 200;
        }
        image.rgba_mut()[7] = 1;
        assert_eq!(image.rgba(), &[200, 0, 0, 255, 200, 9, 9, 1]);
    }
}
