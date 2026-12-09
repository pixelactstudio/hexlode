//! ICO files with PNG images inside, which every current browser and Windows since Vista read
//! (`file-items/ico.ts`). Layout: a 6-byte header, a 16-byte directory entry per image, then the
//! PNG files.

use crate::error::{NodeError, codes};

const HEADER: usize = 6;
const ENTRY: usize = 16;

/// A PNG file to put in an ICO file (`IcoImage`).
pub(crate) struct IcoImage<'a> {
    pub width: u32,
    pub height: u32,
    pub png: &'a [u8],
}

fn too_large() -> NodeError {
    NodeError::new(codes::CODEC_FAILED, "The icons do not fit in an ICO file.")
}

/// A directory size byte: 256 and larger are written as 0.
fn side(value: u32) -> u8 {
    u8::try_from(value).unwrap_or(0)
}

/// Packs PNG files into an ICO file (`packIco`).
pub(crate) fn pack_ico(images: &[IcoImage<'_>]) -> Result<Vec<u8>, NodeError> {
    let count = u16::try_from(images.len()).map_err(|_| too_large())?;
    let mut offset = HEADER + ENTRY * images.len();
    let mut directory = Vec::with_capacity(offset);
    directory.extend_from_slice(&[0, 0]);
    directory.extend_from_slice(&1_u16.to_le_bytes());
    directory.extend_from_slice(&count.to_le_bytes());
    for image in images {
        let size = u32::try_from(image.png.len()).map_err(|_| too_large())?;
        let at = u32::try_from(offset).map_err(|_| too_large())?;
        directory.extend_from_slice(&[side(image.width), side(image.height), 0, 0]);
        directory.extend_from_slice(&1_u16.to_le_bytes());
        directory.extend_from_slice(&32_u16.to_le_bytes());
        directory.extend_from_slice(&size.to_le_bytes());
        directory.extend_from_slice(&at.to_le_bytes());
        offset = offset.checked_add(image.png.len()).ok_or_else(too_large)?;
    }
    u32::try_from(offset).map_err(|_| too_large())?;
    let mut bytes = directory;
    bytes.reserve(offset.saturating_sub(bytes.len()));
    for image in images {
        bytes.extend_from_slice(image.png);
    }
    Ok(bytes)
}

#[cfg(test)]
pub(crate) mod tests {
    //! Reads ICO directories back, for the tests of this module and of Favicon / App icons.

    use super::*;

    /// One directory entry: width, height (0 meaning 256), and the image's bytes.
    pub(crate) struct ReadIcon {
        pub width: u8,
        pub height: u8,
        pub bits: u16,
        pub png: Vec<u8>,
    }

    /// Parses an ICO file's header and directory, checking every entry points inside the file.
    pub(crate) fn read_ico(bytes: &[u8]) -> Vec<ReadIcon> {
        let word = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
        let long = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        assert_eq!((word(0), word(2)), (0, 1), "not an icon file");
        let count = usize::from(word(4));
        (0..count)
            .map(|index| {
                let at = HEADER + index * ENTRY;
                assert_eq!(word(at + 4), 1, "colour planes");
                let (size, offset) = (long(at + 8), long(at + 12));
                assert!(offset >= HEADER + count * ENTRY && offset + size <= bytes.len());
                ReadIcon {
                    width: bytes[at],
                    height: bytes[at + 1],
                    bits: word(at + 6),
                    png: bytes[offset..offset + size].to_vec(),
                }
            })
            .collect()
    }

    #[test]
    fn directories_point_at_each_image() {
        let small = [1_u8, 2, 3];
        let large = [4_u8; 5];
        let bytes = pack_ico(&[
            IcoImage {
                width: 16,
                height: 16,
                png: &small,
            },
            IcoImage {
                width: 256,
                height: 300,
                png: &large,
            },
        ])
        .unwrap();
        assert_eq!(bytes.len(), 6 + 32 + 8);
        let icons = read_ico(&bytes);
        assert_eq!(icons.len(), 2);
        assert_eq!(
            (icons[0].width, icons[0].height, icons[0].bits),
            (16, 16, 32)
        );
        assert_eq!(icons[0].png, small);
        assert_eq!((icons[1].width, icons[1].height), (0, 0));
        assert_eq!(icons[1].png, large);
    }
}
