//! Reads and rewrites the orientation tag of an EXIF block in place, as `parseExif` and
//! `setExifOrientation` do. Every other byte of the block stays as it was.

/// The EXIF tag of the camera orientation.
const ORIENTATION_TAG: u16 = 0x0112;
/// The TIFF type of a 16-bit unsigned value.
const SHORT: u16 = 3;
/// Some containers keep this header in front of the TIFF structure.
const EXIF_HEADER: &[u8] = b"Exif\0\0";

/// Where the orientation value sits in a block, and its byte order.
struct OrientationField {
    at: usize,
    little_endian: bool,
}

fn read_u16(bytes: &[u8], at: usize, little_endian: bool) -> Option<u16> {
    let pair: [u8; 2] = bytes.get(at..at.checked_add(2)?)?.try_into().ok()?;
    Some(if little_endian {
        u16::from_le_bytes(pair)
    } else {
        u16::from_be_bytes(pair)
    })
}

fn read_u32(bytes: &[u8], at: usize, little_endian: bool) -> Option<u32> {
    let quad: [u8; 4] = bytes.get(at..at.checked_add(4)?)?.try_into().ok()?;
    Some(if little_endian {
        u32::from_le_bytes(quad)
    } else {
        u32::from_be_bytes(quad)
    })
}

fn find_orientation(exif: &[u8]) -> Option<OrientationField> {
    let base = if exif.starts_with(EXIF_HEADER) {
        EXIF_HEADER.len()
    } else {
        0
    };
    let little_endian = match exif.get(base..base + 2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    if read_u16(exif, base + 2, little_endian)? != 42 {
        return None;
    }
    let ifd = base.checked_add(read_u32(exif, base + 4, little_endian)? as usize)?;
    let count = read_u16(exif, ifd, little_endian)?;
    for index in 0..usize::from(count) {
        let entry = ifd.checked_add(2 + index * 12)?;
        if read_u16(exif, entry, little_endian)? != ORIENTATION_TAG {
            continue;
        }
        let kind = read_u16(exif, entry + 2, little_endian)?;
        let values = read_u32(exif, entry + 4, little_endian)?;
        if kind != SHORT || values < 1 {
            return None;
        }
        // The value fits in the entry's four value bytes.
        read_u16(exif, entry + 8, little_endian)?;
        return Some(OrientationField {
            at: entry + 8,
            little_endian,
        });
    }
    None
}

/// The orientation tag (1 to 8). Missing, damaged or out-of-range tags read as 1.
pub fn orientation(exif: Option<&[u8]>) -> u16 {
    exif.and_then(|exif| {
        let field = find_orientation(exif)?;
        read_u16(exif, field.at, field.little_endian)
    })
    .filter(|value| (1..=8).contains(value))
    .unwrap_or(1)
}

/// A copy of the block with its orientation tag set to `value`. A block without the tag is
/// returned unchanged.
pub fn set_orientation(exif: &[u8], value: u16) -> Vec<u8> {
    let mut copy = exif.to_vec();
    if let Some(field) = find_orientation(exif) {
        let bytes = if field.little_endian {
            value.to_le_bytes()
        } else {
            value.to_be_bytes()
        };
        copy[field.at..field.at + 2].copy_from_slice(&bytes);
    }
    copy
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A TIFF block whose IFD0 holds a Make tag then the orientation tag.
    pub(crate) fn block(little_endian: bool, value: u16) -> Vec<u8> {
        let u16b = |value: u16| {
            if little_endian {
                value.to_le_bytes()
            } else {
                value.to_be_bytes()
            }
        };
        let u32b = |value: u32| {
            if little_endian {
                value.to_le_bytes()
            } else {
                value.to_be_bytes()
            }
        };
        let mut bytes = Vec::new();
        bytes.extend_from_slice(if little_endian { b"II" } else { b"MM" });
        bytes.extend_from_slice(&u16b(42));
        bytes.extend_from_slice(&u32b(8));
        bytes.extend_from_slice(&u16b(2));
        // Make, ASCII, 4 bytes inline: "Hex\0".
        bytes.extend_from_slice(&u16b(0x010f));
        bytes.extend_from_slice(&u16b(2));
        bytes.extend_from_slice(&u32b(4));
        bytes.extend_from_slice(b"Hex\0");
        // Orientation, SHORT, 1 value.
        bytes.extend_from_slice(&u16b(ORIENTATION_TAG));
        bytes.extend_from_slice(&u16b(SHORT));
        bytes.extend_from_slice(&u32b(1));
        bytes.extend_from_slice(&u16b(value));
        bytes.extend_from_slice(&[0, 0]);
        bytes.extend_from_slice(&u32b(0));
        bytes
    }

    #[test]
    fn reads_both_byte_orders() {
        assert_eq!(orientation(Some(&block(true, 6))), 6);
        assert_eq!(orientation(Some(&block(false, 8))), 8);
        let mut prefixed = EXIF_HEADER.to_vec();
        prefixed.extend_from_slice(&block(false, 3));
        assert_eq!(orientation(Some(&prefixed)), 3);
    }

    #[test]
    fn missing_or_damaged_tags_read_as_one() {
        assert_eq!(orientation(None), 1);
        assert_eq!(orientation(Some(b"nonsense")), 1);
        assert_eq!(orientation(Some(&block(true, 0))), 1);
        assert_eq!(orientation(Some(&block(true, 9))), 1);
        let cut = block(true, 6);
        assert_eq!(orientation(Some(&cut[..20])), 1);
    }

    #[test]
    fn rewrites_only_the_tag() {
        for little_endian in [true, false] {
            let original = block(little_endian, 6);
            let upright = set_orientation(&original, 1);
            assert_eq!(orientation(Some(&upright)), 1);
            assert_eq!(upright.len(), original.len());
            let changed = original
                .iter()
                .zip(&upright)
                .filter(|(a, b)| a != b)
                .count();
            assert_eq!(changed, 1);
        }
        assert_eq!(set_orientation(b"nonsense", 1), b"nonsense");
    }
}
