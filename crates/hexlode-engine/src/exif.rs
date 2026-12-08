//! Reads a few facts from an EXIF block (orientation, copyright, artist, whether it holds GPS
//! data) and rewrites the orientation tag in place, as `parseExif` and `setExifOrientation` do.
//! Every other byte of the block stays as it was.

/// The camera orientation tag.
pub const ORIENTATION_TAG: u16 = 0x0112;
/// The artist tag.
pub const ARTIST_TAG: u16 = 0x013b;
/// The copyright tag.
pub const COPYRIGHT_TAG: u16 = 0x8298;
/// The pointer to the GPS IFD.
pub const GPS_IFD_TAG: u16 = 0x8825;

/// The TIFF type of 8-bit ASCII text.
const ASCII: u16 = 2;
/// The TIFF type of a 16-bit unsigned value.
const SHORT: u16 = 3;
/// The TIFF type of a 32-bit unsigned value.
const LONG: u16 = 4;
/// The TIFF type of an IFD offset.
const IFD: u16 = 13;
/// Some containers keep this header in front of the TIFF structure.
const EXIF_HEADER: &[u8] = b"Exif\0\0";

/// A TIFF structure: where it starts in the block and its byte order.
struct Tiff<'a> {
    bytes: &'a [u8],
    base: usize,
    little_endian: bool,
}

/// One IFD entry.
struct Entry {
    kind: u16,
    count: u32,
    /// Where the entry's four value bytes sit in the block.
    value_at: usize,
}

impl<'a> Tiff<'a> {
    fn parse(bytes: &'a [u8]) -> Option<Self> {
        let base = if bytes.starts_with(EXIF_HEADER) {
            EXIF_HEADER.len()
        } else {
            0
        };
        let little_endian = match bytes.get(base..base + 2)? {
            b"II" => true,
            b"MM" => false,
            _ => return None,
        };
        let tiff = Self {
            bytes,
            base,
            little_endian,
        };
        (tiff.u16_at(base + 2)? == 42).then_some(tiff)
    }

    fn u16_at(&self, at: usize) -> Option<u16> {
        let pair: [u8; 2] = self.bytes.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if self.little_endian {
            u16::from_le_bytes(pair)
        } else {
            u16::from_be_bytes(pair)
        })
    }

    fn u32_at(&self, at: usize) -> Option<u32> {
        let quad: [u8; 4] = self.bytes.get(at..at.checked_add(4)?)?.try_into().ok()?;
        Some(if self.little_endian {
            u32::from_le_bytes(quad)
        } else {
            u32::from_be_bytes(quad)
        })
    }

    /// Where an offset inside the TIFF structure sits in the block.
    fn offset(&self, offset: u32) -> Option<usize> {
        self.base.checked_add(usize::try_from(offset).ok()?)
    }

    fn ifd0(&self) -> Option<usize> {
        self.offset(self.u32_at(self.base + 4)?)
    }

    /// The number of entries of the IFD at `ifd`.
    fn entries(&self, ifd: usize) -> Option<usize> {
        self.u16_at(ifd).map(usize::from)
    }

    fn find(&self, ifd: usize, tag: u16) -> Option<Entry> {
        for index in 0..self.entries(ifd)? {
            let entry = ifd.checked_add(2 + index * 12)?;
            if self.u16_at(entry)? != tag {
                continue;
            }
            // The value bytes must be inside the block.
            self.u32_at(entry + 8)?;
            return Some(Entry {
                kind: self.u16_at(entry + 2)?,
                count: self.u32_at(entry + 4)?,
                value_at: entry + 8,
            });
        }
        None
    }

    fn text(&self, entry: &Entry) -> Option<String> {
        if entry.kind != ASCII {
            return None;
        }
        let length = usize::try_from(entry.count).ok()?;
        let start = if length <= 4 {
            entry.value_at
        } else {
            self.offset(self.u32_at(entry.value_at)?)?
        };
        let raw = self.bytes.get(start..start.checked_add(length)?)?;
        let text = String::from_utf8_lossy(raw);
        Some(text.trim_end_matches('\0').to_owned())
    }
}

fn orientation_entry(tiff: &Tiff<'_>) -> Option<Entry> {
    let entry = tiff.find(tiff.ifd0()?, ORIENTATION_TAG)?;
    (entry.kind == SHORT && entry.count >= 1).then_some(entry)
}

/// The orientation tag (1 to 8). Missing, damaged or out-of-range tags read as 1.
pub fn orientation(exif: Option<&[u8]>) -> u16 {
    exif.and_then(|exif| {
        let tiff = Tiff::parse(exif)?;
        tiff.u16_at(orientation_entry(&tiff)?.value_at)
    })
    .filter(|value| (1..=8).contains(value))
    .unwrap_or(1)
}

/// A copy of the block with its orientation tag set to `value`. A block without the tag is
/// returned unchanged.
pub fn set_orientation(exif: &[u8], value: u16) -> Vec<u8> {
    let mut copy = exif.to_vec();
    let found = Tiff::parse(exif).and_then(|tiff| {
        let entry = orientation_entry(&tiff)?;
        Some((entry.value_at, tiff.little_endian))
    });
    if let Some((at, little_endian)) = found {
        let bytes = if little_endian {
            value.to_le_bytes()
        } else {
            value.to_be_bytes()
        };
        copy[at..at + 2].copy_from_slice(&bytes);
    }
    copy
}

/// The text of an ASCII tag in IFD0, such as [`COPYRIGHT_TAG`] or [`ARTIST_TAG`].
pub fn text_tag(exif: &[u8], tag: u16) -> Option<String> {
    let tiff = Tiff::parse(exif)?;
    let entry = tiff.find(tiff.ifd0()?, tag)?;
    tiff.text(&entry)
}

/// Whether the block holds location data: a GPS IFD with at least one entry.
pub fn has_gps(exif: &[u8]) -> bool {
    let gps = || {
        let tiff = Tiff::parse(exif)?;
        let entry = tiff.find(tiff.ifd0()?, GPS_IFD_TAG)?;
        if entry.kind != LONG && entry.kind != IFD {
            return None;
        }
        let ifd = tiff.offset(tiff.u32_at(entry.value_at)?)?;
        tiff.entries(ifd)
    };
    gps().is_some_and(|entries| entries > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Writer {
        little_endian: bool,
        bytes: Vec<u8>,
    }

    impl Writer {
        fn u16(&mut self, value: u16) {
            let bytes = if self.little_endian {
                value.to_le_bytes()
            } else {
                value.to_be_bytes()
            };
            self.bytes.extend_from_slice(&bytes);
        }

        fn u32(&mut self, value: u32) {
            let bytes = if self.little_endian {
                value.to_le_bytes()
            } else {
                value.to_be_bytes()
            };
            self.bytes.extend_from_slice(&bytes);
        }

        fn entry(&mut self, tag: u16, kind: u16, count: u32, value: [u8; 4]) {
            self.u16(tag);
            self.u16(kind);
            self.u32(count);
            self.bytes.extend_from_slice(&value);
        }
    }

    /// A TIFF block with Make, orientation, copyright (stored after the IFD) and a GPS IFD.
    fn block(little_endian: bool, orientation: u16) -> Vec<u8> {
        let mut writer = Writer {
            little_endian,
            bytes: Vec::new(),
        };
        writer
            .bytes
            .extend_from_slice(if little_endian { b"II" } else { b"MM" });
        writer.u16(42);
        writer.u32(8);
        // IFD0 at 8: 4 entries (2 + 48 bytes) and a next-IFD offset (4 bytes) end at 62.
        writer.u16(4);
        writer.entry(0x010f, ASCII, 4, *b"Hex\0");
        let mut value = [0; 4];
        let short = if little_endian {
            orientation.to_le_bytes()
        } else {
            orientation.to_be_bytes()
        };
        value[..2].copy_from_slice(&short);
        writer.entry(ORIENTATION_TAG, SHORT, 1, value);
        let at = |offset: u32| {
            if little_endian {
                offset.to_le_bytes()
            } else {
                offset.to_be_bytes()
            }
        };
        writer.entry(COPYRIGHT_TAG, ASCII, 9, at(62));
        writer.entry(GPS_IFD_TAG, LONG, 1, at(72));
        writer.u32(0);
        // Copyright text at 62, padded to 72.
        writer.bytes.extend_from_slice(b"(c) 2026\0\0");
        // GPS IFD at 72 with one entry.
        writer.u16(1);
        writer.entry(0x0001, ASCII, 2, *b"N\0\0\0");
        writer.u32(0);
        writer.bytes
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

    #[test]
    fn reads_text_and_location() {
        for little_endian in [true, false] {
            let exif = block(little_endian, 1);
            assert_eq!(text_tag(&exif, COPYRIGHT_TAG).as_deref(), Some("(c) 2026"));
            assert_eq!(text_tag(&exif, 0x010f).as_deref(), Some("Hex"));
            assert_eq!(text_tag(&exif, ARTIST_TAG), None);
            assert!(has_gps(&exif));
        }
        assert!(!has_gps(b"nonsense"));
    }
}
