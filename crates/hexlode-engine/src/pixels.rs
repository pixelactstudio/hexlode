//! Decoded pixels and the geometric operations nodes share, as `pixel-ops.ts` defines them.

/// RGBA pixels, 8 bits per channel with straight alpha, stored row by row from the top left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pixels {
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// `width * height * 4` bytes.
    pub data: Vec<u8>,
}

/// A flip direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flip {
    /// Mirror left to right.
    Horizontal,
    /// Mirror top to bottom.
    Vertical,
}

impl Pixels {
    /// Pixels of a size, or `None` when `data` does not hold exactly `width * height * 4` bytes.
    pub fn new(width: u32, height: u32, data: Vec<u8>) -> Option<Self> {
        let expected = (width as usize)
            .checked_mul(height as usize)?
            .checked_mul(4)?;
        (data.len() == expected && width > 0 && height > 0).then_some(Self {
            width,
            height,
            data,
        })
    }

    /// The bytes the pixels hold.
    pub fn byte_len(&self) -> usize {
        self.data.len()
    }

    /// The RGBA value at a pixel, or `None` outside the image.
    pub fn pixel(&self, x: u32, y: u32) -> Option<[u8; 4]> {
        if x >= self.width || y >= self.height {
            return None;
        }
        let at = (y as usize * self.width as usize + x as usize) * 4;
        let bytes = self.data.get(at..at + 4)?;
        Some([bytes[0], bytes[1], bytes[2], bytes[3]])
    }

    /// Whether any pixel is not fully opaque.
    pub fn has_transparency(&self) -> bool {
        self.data
            .as_chunks::<4>()
            .0
            .iter()
            .any(|pixel| pixel[3] < 255)
    }

    /// A new image `width` by `height` whose pixel `(x, y)` is the source pixel at the index
    /// `source(x, y)`.
    fn remap(&self, width: u32, height: u32, source: impl Fn(usize, usize) -> usize) -> Self {
        let mut data = Vec::with_capacity(self.data.len());
        for y in 0..height as usize {
            for x in 0..width as usize {
                let at = source(x, y) * 4;
                data.extend_from_slice(&self.data[at..at + 4]);
            }
        }
        Self {
            width,
            height,
            data,
        }
    }

    /// Clockwise quarter turns: 90, 180 or 270 degrees. Any other angle leaves the pixels as
    /// they are.
    #[must_use]
    pub fn rotate(self, degrees: u32) -> Self {
        let (w, h) = (self.width as usize, self.height as usize);
        match degrees {
            90 => self.remap(self.height, self.width, |x, y| (h - 1 - x) * w + y),
            180 => self.remap(self.width, self.height, |x, y| {
                (h - 1 - y) * w + (w - 1 - x)
            }),
            270 => self.remap(self.height, self.width, |x, y| x * w + (w - 1 - y)),
            _ => self,
        }
    }

    /// Mirrors the pixels.
    #[must_use]
    pub fn flip(&self, direction: Flip) -> Self {
        let (w, h) = (self.width as usize, self.height as usize);
        match direction {
            Flip::Horizontal => self.remap(self.width, self.height, |x, y| y * w + (w - 1 - x)),
            Flip::Vertical => self.remap(self.width, self.height, |x, y| (h - 1 - y) * w + x),
        }
    }

    /// Turns stored pixels upright according to an EXIF orientation tag (1 to 8).
    #[must_use]
    pub fn apply_orientation(self, orientation: u16) -> Self {
        match orientation {
            2 => self.flip(Flip::Horizontal),
            3 => self.rotate(180),
            4 => self.flip(Flip::Vertical),
            5 => self.rotate(90).flip(Flip::Horizontal),
            6 => self.rotate(90),
            7 => self.rotate(270).flip(Flip::Horizontal),
            8 => self.rotate(270),
            _ => self,
        }
    }

    /// The area `width` by `height` at `(x, y)`, clamped to the image and at least 1 by 1.
    #[must_use]
    pub fn crop(&self, x: u32, y: u32, width: u32, height: u32) -> Self {
        if self.width == 0 || self.height == 0 {
            return self.clone();
        }
        let x = x.min(self.width - 1);
        let y = y.min(self.height - 1);
        let width = width.clamp(1, self.width - x);
        let height = height.clamp(1, self.height - y);
        let row = self.width as usize * 4;
        let mut data = Vec::with_capacity(width as usize * height as usize * 4);
        for line in y as usize..(y + height) as usize {
            let start = line * row + x as usize * 4;
            data.extend_from_slice(&self.data[start..start + width as usize * 4]);
        }
        Self {
            width,
            height,
            data,
        }
    }
}

/// Width and height as a viewer shows them, after the orientation tag.
pub fn display_size(width: u32, height: u32, orientation: u16) -> (u32, u32) {
    if orientation >= 5 {
        (height, width)
    } else {
        (width, height)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 3 by 2 image whose pixels are numbered 0 to 5 in their red channel.
    fn numbered() -> Pixels {
        let data = (0..6).flat_map(|value| [value, 0, 0, 255]).collect();
        Pixels::new(3, 2, data).unwrap()
    }

    fn reds(pixels: &Pixels) -> Vec<u8> {
        pixels
            .data
            .as_chunks::<4>()
            .0
            .iter()
            .map(|pixel| pixel[0])
            .collect()
    }

    #[test]
    fn new_checks_the_length() {
        assert!(Pixels::new(2, 2, vec![0; 16]).is_some());
        assert!(Pixels::new(2, 2, vec![0; 15]).is_none());
        assert!(Pixels::new(0, 2, Vec::new()).is_none());
    }

    #[test]
    fn rotations_turn_clockwise() {
        // 0 1 2      3 0
        // 3 4 5  ->  4 1
        //            5 2
        let turned = numbered().rotate(90);
        assert_eq!((turned.width, turned.height), (2, 3));
        assert_eq!(reds(&turned), [3, 0, 4, 1, 5, 2]);
        assert_eq!(reds(&numbered().rotate(180)), [5, 4, 3, 2, 1, 0]);
        assert_eq!(reds(&numbered().rotate(270)), [2, 5, 1, 4, 0, 3]);
        assert_eq!(numbered().rotate(45), numbered());
    }

    #[test]
    fn flips_mirror() {
        assert_eq!(reds(&numbered().flip(Flip::Horizontal)), [2, 1, 0, 5, 4, 3]);
        assert_eq!(reds(&numbered().flip(Flip::Vertical)), [3, 4, 5, 0, 1, 2]);
    }

    #[test]
    fn orientations_turn_images_upright() {
        assert_eq!(numbered().apply_orientation(1), numbered());
        assert_eq!(numbered().apply_orientation(6), numbered().rotate(90));
        assert_eq!(numbered().apply_orientation(8), numbered().rotate(270));
        assert_eq!(reds(&numbered().apply_orientation(5)), [0, 3, 1, 4, 2, 5]);
        assert_eq!(reds(&numbered().apply_orientation(7)), [5, 2, 4, 1, 3, 0]);
        assert_eq!(numbered().apply_orientation(9), numbered());
    }

    #[test]
    fn crops_keep_the_area_inside_the_image() {
        let area = numbered().crop(1, 0, 2, 2);
        assert_eq!((area.width, area.height), (2, 2));
        assert_eq!(reds(&area), [1, 2, 4, 5]);
        let clamped = numbered().crop(2, 1, 10, 10);
        assert_eq!(reds(&clamped), [5]);
    }

    #[test]
    fn transparency_and_lookup() {
        let mut pixels = numbered();
        assert!(!pixels.has_transparency());
        pixels.data[7] = 254;
        assert!(pixels.has_transparency());
        assert_eq!(pixels.pixel(2, 1), Some([5, 0, 0, 255]));
        assert_eq!(pixels.pixel(3, 0), None);
        assert_eq!(display_size(3, 2, 6), (2, 3));
        assert_eq!(display_size(3, 2, 3), (3, 2));
    }
}
