//! Reads and rewrites TIFF-structured EXIF blocks. Rewriting keeps IFD0, the Exif IFD and the GPS
//! IFD as they were and drops the thumbnail IFD, the maker note and the interoperability IFD,
//! whose internal offsets cannot be relocated safely.

use serde::{Deserialize, Serialize};

use crate::bytes::{u16_in, u32_in, usize_of};

pub(crate) const TAG_MAKE: u16 = 0x010f;
pub(crate) const TAG_MODEL: u16 = 0x0110;
pub(crate) const TAG_ORIENTATION: u16 = 0x0112;
pub(crate) const TAG_ARTIST: u16 = 0x013b;
pub(crate) const TAG_COPYRIGHT: u16 = 0x8298;
const TAG_EXIF_IFD: u16 = 0x8769;
const TAG_GPS_IFD: u16 = 0x8825;
const TAG_DATE_TAKEN: u16 = 0x9003;
const TAG_MAKER_NOTE: u16 = 0x927c;
const TAG_INTEROP_IFD: u16 = 0xa005;
const POINTER_TAGS: [u16; 3] = [TAG_EXIF_IFD, TAG_GPS_IFD, TAG_INTEROP_IFD];

const TYPE_ASCII: u16 = 2;
const TYPE_SHORT: u16 = 3;
const TYPE_LONG: u16 = 4;
const TYPE_RATIONAL: u16 = 5;

/// The most entries an IFD can hold: its count is a 16-bit field.
const MAX_IFD_ENTRIES: usize = u16::MAX as usize;

fn type_size(kind: u16) -> u64 {
    match kind {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 => 4,
        5 | 10 | 12 => 8,
        _ => 0,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Entry {
    pub tag: u16,
    pub kind: u16,
    pub count: u32,
    /// The raw value bytes in the block's byte order.
    pub value: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Block {
    pub little_endian: bool,
    pub ifd0: Vec<Entry>,
    pub exif: Vec<Entry>,
    pub gps: Vec<Entry>,
}

/// Caps the bytes copied out of one block, so entries that all point at the same large value
/// cannot multiply its size.
struct Budget(usize);

impl Budget {
    fn take(&mut self, size: usize) -> bool {
        if size > self.0 {
            return false;
        }
        self.0 -= size;
        true
    }
}

fn read_ifd(bytes: &[u8], offset: u32, little_endian: bool, budget: &mut Budget) -> Vec<Entry> {
    let offset = usize_of(offset);
    let mut entries = Vec::new();
    if offset == 0 {
        return entries;
    }
    let Some(count) = u16_in(bytes, offset, little_endian) else {
        return entries;
    };
    for index in 0..usize::from(count) {
        let at = offset + 2 + index * 12;
        if at + 12 > bytes.len() {
            break;
        }
        let (Some(tag), Some(kind), Some(count)) = (
            u16_in(bytes, at, little_endian),
            u16_in(bytes, at + 2, little_endian),
            u32_in(bytes, at + 4, little_endian),
        ) else {
            break;
        };
        let size = type_size(kind) * u64::from(count);
        if size == 0 {
            continue;
        }
        let start = if size <= 4 {
            Some(at + 8)
        } else {
            u32_in(bytes, at + 8, little_endian).map(usize_of)
        };
        let Some(value) = start.and_then(|start| {
            let end = start.checked_add(usize::try_from(size).ok()?)?;
            bytes.get(start..end)
        }) else {
            continue;
        };
        if !budget.take(value.len()) {
            break;
        }
        entries.push(Entry {
            tag,
            kind,
            count,
            value: value.to_vec(),
        });
    }
    entries
}

/// Parses a block, or returns `None` when it does not start with a TIFF header.
pub(crate) fn read_block(bytes: &[u8]) -> Option<Block> {
    if bytes.len() < 8 {
        return None;
    }
    let little_endian = match bytes.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    if u16_in(bytes, 2, little_endian)? != 42 {
        return None;
    }
    let mut budget = Budget(bytes.len().saturating_mul(2));
    let ifd0 = read_ifd(
        bytes,
        u32_in(bytes, 4, little_endian)?,
        little_endian,
        &mut budget,
    );
    let pointer = |tag: u16| {
        ifd0.iter()
            .find(|entry| entry.tag == tag)
            .and_then(|entry| u32_in(&entry.value, 0, little_endian))
            .unwrap_or(0)
    };
    let exif_offset = pointer(TAG_EXIF_IFD);
    let gps_offset = pointer(TAG_GPS_IFD);
    let exif = read_ifd(bytes, exif_offset, little_endian, &mut budget);
    let gps = read_ifd(bytes, gps_offset, little_endian, &mut budget);
    Some(Block {
        little_endian,
        ifd0,
        exif,
        gps,
    })
}

fn put_u16(bytes: &mut [u8], at: usize, value: u16, little_endian: bool) {
    let encoded = if little_endian {
        value.to_le_bytes()
    } else {
        value.to_be_bytes()
    };
    bytes[at..at + 2].copy_from_slice(&encoded);
}

fn put_u32(bytes: &mut [u8], at: usize, value: u32, little_endian: bool) {
    let encoded = if little_endian {
        value.to_le_bytes()
    } else {
        value.to_be_bytes()
    };
    bytes[at..at + 4].copy_from_slice(&encoded);
}

fn ifd_size(entries: &[Entry]) -> usize {
    2 + entries.len() * 12 + 4
}

/// The bytes an IFD's values take after it: values over four bytes, padded to an even length.
fn extra_size(entries: &[Entry]) -> usize {
    entries
        .iter()
        .filter(|entry| entry.value.len() > 4)
        .map(|entry| entry.value.len() + entry.value.len() % 2)
        .sum()
}

fn pointer_entry(tag: u16) -> Entry {
    Entry {
        tag,
        kind: TYPE_LONG,
        count: 1,
        value: vec![0; 4],
    }
}

/// Serialises a block with IFD0 first, then the Exif IFD, then the GPS IFD.
pub(crate) fn write_block(block: &Block) -> Vec<u8> {
    let little_endian = block.little_endian;
    let mut exif: Vec<Entry> = block
        .exif
        .iter()
        .filter(|entry| entry.tag != TAG_MAKER_NOTE && !POINTER_TAGS.contains(&entry.tag))
        .cloned()
        .collect();
    let mut gps = block.gps.clone();
    let mut ifd0: Vec<Entry> = block
        .ifd0
        .iter()
        .filter(|entry| !POINTER_TAGS.contains(&entry.tag))
        .cloned()
        .collect();
    if !exif.is_empty() {
        ifd0.push(pointer_entry(TAG_EXIF_IFD));
    }
    if !gps.is_empty() {
        ifd0.push(pointer_entry(TAG_GPS_IFD));
    }
    ifd0.sort_by_key(|entry| entry.tag);
    ifd0.truncate(MAX_IFD_ENTRIES);
    exif.truncate(MAX_IFD_ENTRIES);
    gps.truncate(MAX_IFD_ENTRIES);

    let footprint = |entries: &[Entry]| {
        if entries.is_empty() {
            0
        } else {
            ifd_size(entries) + extra_size(entries)
        }
    };
    let ifd0_at = 8;
    let exif_at = ifd0_at + footprint(&ifd0);
    let gps_at = exif_at + footprint(&exif);
    let total = gps_at + footprint(&gps);

    for entry in &mut ifd0 {
        let target = match entry.tag {
            TAG_EXIF_IFD => exif_at,
            TAG_GPS_IFD => gps_at,
            _ => continue,
        };
        let mut value = vec![0; 4];
        put_u32(&mut value, 0, target as u32, little_endian);
        entry.value = value;
    }

    let mut bytes = vec![0; total];
    bytes[..2].copy_from_slice(if little_endian { b"II" } else { b"MM" });
    put_u16(&mut bytes, 2, 42, little_endian);
    put_u32(&mut bytes, 4, ifd0_at as u32, little_endian);
    for (entries, start) in [(&ifd0, ifd0_at), (&exif, exif_at), (&gps, gps_at)] {
        if entries.is_empty() {
            continue;
        }
        let mut data_at = start + ifd_size(entries);
        put_u16(&mut bytes, start, entries.len() as u16, little_endian);
        for (index, entry) in entries.iter().enumerate() {
            let at = start + 2 + index * 12;
            put_u16(&mut bytes, at, entry.tag, little_endian);
            put_u16(&mut bytes, at + 2, entry.kind, little_endian);
            put_u32(&mut bytes, at + 4, entry.count, little_endian);
            if entry.value.len() <= 4 {
                bytes[at + 8..at + 8 + entry.value.len()].copy_from_slice(&entry.value);
            } else {
                put_u32(&mut bytes, at + 8, data_at as u32, little_endian);
                bytes[data_at..data_at + entry.value.len()].copy_from_slice(&entry.value);
                data_at += entry.value.len() + entry.value.len() % 2;
            }
        }
        put_u32(&mut bytes, start + 2 + entries.len() * 12, 0, little_endian);
    }
    bytes
}

/// A text value, read as Latin-1 up to its first NUL and trimmed. `None` when empty.
fn text(entry: Option<&Entry>) -> Option<String> {
    let entry = entry.filter(|entry| entry.kind == TYPE_ASCII)?;
    let end = entry
        .value
        .iter()
        .position(|&byte| byte == 0)
        .unwrap_or(entry.value.len());
    let value: String = entry.value[..end].iter().copied().map(char::from).collect();
    let trimmed = value.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn numbers(entry: Option<&Entry>, little_endian: bool) -> Vec<f64> {
    let Some(entry) = entry else {
        return Vec::new();
    };
    let count = usize_of(entry.count);
    match entry.kind {
        TYPE_SHORT => entry
            .value
            .as_chunks::<2>()
            .0
            .iter()
            .take(count)
            .filter_map(|value| u16_in(value, 0, little_endian).map(f64::from))
            .collect(),
        TYPE_LONG => entry
            .value
            .as_chunks::<4>()
            .0
            .iter()
            .take(count)
            .filter_map(|value| u32_in(value, 0, little_endian).map(f64::from))
            .collect(),
        TYPE_RATIONAL => entry
            .value
            .as_chunks::<8>()
            .0
            .iter()
            .take(count)
            .filter_map(|value| {
                let numerator = u32_in(value, 0, little_endian)?;
                let denominator = u32_in(value, 4, little_endian)?;
                Some(if denominator == 0 {
                    0.0
                } else {
                    f64::from(numerator) / f64::from(denominator)
                })
            })
            .collect(),
        _ => Vec::new(),
    }
}

fn find(entries: &[Entry], tag: u16) -> Option<&Entry> {
    entries.iter().find(|entry| entry.tag == tag)
}

fn coordinate(block: &Block, value_tag: u16, ref_tag: u16, negative: &str) -> Option<f64> {
    let values = numbers(find(&block.gps, value_tag), block.little_endian);
    let degrees = *values.first()?;
    let minutes = values.get(1).copied().unwrap_or(0.0);
    let seconds = values.get(2).copied().unwrap_or(0.0);
    let value = degrees + minutes / 60.0 + seconds / 3600.0;
    Some(
        if text(find(&block.gps, ref_tag)).as_deref() == Some(negative) {
            -value
        } else {
            value
        },
    )
}

/// A latitude and longitude in decimal degrees, south and west negative.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Location {
    pub latitude: f64,
    pub longitude: f64,
}

/// The EXIF fields the app shows and filters on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifSummary {
    /// The EXIF orientation, 1 to 8. 1 when the tag is missing or out of range.
    pub orientation: u16,
    pub make: Option<String>,
    pub model: Option<String>,
    pub artist: Option<String>,
    pub copyright: Option<String>,
    pub date_taken: Option<String>,
    pub has_gps: bool,
    pub location: Option<Location>,
}

/// Reads the summary of an EXIF block. A missing or unreadable block gives an empty summary.
pub fn parse_exif(bytes: Option<&[u8]>) -> ExifSummary {
    let block = bytes.and_then(read_block);
    let Some(block) = block else {
        return ExifSummary {
            orientation: 1,
            make: None,
            model: None,
            artist: None,
            copyright: None,
            date_taken: None,
            has_gps: false,
            location: None,
        };
    };
    let latitude = coordinate(&block, 2, 1, "S");
    let longitude = coordinate(&block, 4, 3, "W");
    ExifSummary {
        orientation: orientation_of(&block),
        make: text(find(&block.ifd0, TAG_MAKE)),
        model: text(find(&block.ifd0, TAG_MODEL)),
        artist: text(find(&block.ifd0, TAG_ARTIST)),
        copyright: text(find(&block.ifd0, TAG_COPYRIGHT)),
        date_taken: text(find(&block.exif, TAG_DATE_TAKEN)),
        has_gps: !block.gps.is_empty(),
        location: latitude
            .zip(longitude)
            .map(|(latitude, longitude)| Location {
                latitude,
                longitude,
            }),
    }
}

fn orientation_of(block: &Block) -> u16 {
    numbers(find(&block.ifd0, TAG_ORIENTATION), block.little_endian)
        .first()
        .copied()
        .filter(|value| value.fract() == 0.0 && (1.0..=8.0).contains(value))
        .map_or(1, |value| value as u16)
}

/// The orientation an EXIF block states, 1 when it states none.
pub(crate) fn orientation(bytes: Option<&[u8]>) -> u16 {
    bytes
        .and_then(read_block)
        .map_or(1, |block| orientation_of(&block))
}

/// Whether an entry is an orientation other than the default, which stripping keeps so photos
/// still display upright.
pub(crate) fn keeps_orientation(entry: &Entry, little_endian: bool) -> bool {
    entry.tag == TAG_ORIENTATION
        && u16_in(&entry.value, 0, little_endian).is_some_and(|value| value != 1)
}

/// Returns a copy with the orientation tag set, adding the tag when it is missing. A block that
/// cannot be read is returned unchanged.
pub fn set_exif_orientation(bytes: &[u8], orientation: u16) -> Vec<u8> {
    let Some(mut block) = read_block(bytes) else {
        return bytes.to_vec();
    };
    let value = if block.little_endian {
        orientation.to_le_bytes()
    } else {
        orientation.to_be_bytes()
    };
    block.ifd0.retain(|entry| entry.tag != TAG_ORIENTATION);
    block.ifd0.push(Entry {
        tag: TAG_ORIENTATION,
        kind: TYPE_SHORT,
        count: 1,
        value: value.to_vec(),
    });
    write_block(&block)
}

/// Returns a copy whose orientation tag says the pixels are upright, changing only that value, so
/// the maker note and thumbnail survive. For pixels a decoder has already turned upright.
pub(crate) fn with_upright_orientation(bytes: &[u8]) -> Vec<u8> {
    let mut copy = bytes.to_vec();
    if orientation(Some(bytes)) == 1 {
        return copy;
    }
    let little_endian = copy.first() == Some(&b'I');
    let Some(ifd0) = u32_in(&copy, 4, little_endian).map(usize_of) else {
        return copy;
    };
    let Some(count) = u16_in(&copy, ifd0, little_endian) else {
        return copy;
    };
    for index in 0..usize::from(count) {
        let at = ifd0 + 2 + index * 12;
        if at + 12 > copy.len() {
            break;
        }
        if u16_in(&copy, at, little_endian) == Some(TAG_ORIENTATION) {
            put_u16(&mut copy, at + 8, 1, little_endian);
        }
    }
    copy
}

/// EXIF text is ASCII by the standard; readers commonly take Latin-1, so © survives. Text with
/// characters beyond Latin-1 is stored as UTF-8. The value ends with a NUL.
fn text_value(text: &str) -> Vec<u8> {
    let mut value: Vec<u8> = if text.chars().all(|character| u32::from(character) <= 0xff) {
        text.chars()
            .map(|character| u32::from(character) as u8)
            .collect()
    } else {
        text.as_bytes().to_vec()
    };
    value.push(0);
    value
}

/// Returns an EXIF block with the given IFD0 text fields set, keeping everything else. Builds a
/// new big-endian block when there is none. Fields that are `None` are not touched.
pub(crate) fn set_exif_text(
    bytes: Option<&[u8]>,
    artist: Option<&str>,
    copyright: Option<&str>,
) -> Vec<u8> {
    let mut block = bytes.and_then(read_block).unwrap_or(Block {
        little_endian: false,
        ifd0: Vec::new(),
        exif: Vec::new(),
        gps: Vec::new(),
    });
    for (tag, text) in [(TAG_ARTIST, artist), (TAG_COPYRIGHT, copyright)] {
        let Some(text) = text else {
            continue;
        };
        let value = text_value(text);
        block.ifd0.retain(|entry| entry.tag != tag);
        block.ifd0.push(Entry {
            tag,
            kind: TYPE_ASCII,
            count: value.len() as u32,
            value,
        });
    }
    write_block(&block)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(little_endian: bool) -> Vec<u8> {
        let mut block = Block {
            little_endian,
            ifd0: Vec::new(),
            exif: Vec::new(),
            gps: Vec::new(),
        };
        block.ifd0.push(Entry {
            tag: TAG_MAKE,
            kind: TYPE_ASCII,
            count: 6,
            value: b"Maker\0".to_vec(),
        });
        let latitude: Vec<u8> = [(51u32, 1u32), (30, 1), (0, 1)]
            .into_iter()
            .flat_map(|(numerator, denominator)| {
                let mut pair = vec![0; 8];
                put_u32(&mut pair, 0, numerator, little_endian);
                put_u32(&mut pair, 4, denominator, little_endian);
                pair
            })
            .collect();
        block.gps.push(Entry {
            tag: 1,
            kind: TYPE_ASCII,
            count: 2,
            value: b"S\0".to_vec(),
        });
        block.gps.push(Entry {
            tag: 2,
            kind: TYPE_RATIONAL,
            count: 3,
            value: latitude.clone(),
        });
        block.gps.push(Entry {
            tag: 3,
            kind: TYPE_ASCII,
            count: 2,
            value: b"E\0".to_vec(),
        });
        block.gps.push(Entry {
            tag: 4,
            kind: TYPE_RATIONAL,
            count: 3,
            value: latitude,
        });
        write_block(&block)
    }

    #[test]
    fn a_written_block_reads_back_in_both_byte_orders() {
        for little_endian in [true, false] {
            let summary = parse_exif(Some(&sample(little_endian)));
            assert_eq!(summary.make.as_deref(), Some("Maker"));
            assert!(summary.has_gps);
            let location = summary.location.expect("location");
            assert!((location.latitude + 51.5).abs() < 1e-9);
            assert!((location.longitude - 51.5).abs() < 1e-9);
            assert_eq!(summary.orientation, 1);
        }
    }

    #[test]
    fn orientation_is_set_then_made_upright_in_place() {
        let rotated = set_exif_orientation(&sample(true), 6);
        assert_eq!(parse_exif(Some(&rotated)).orientation, 6);
        let upright = with_upright_orientation(&rotated);
        assert_eq!(upright.len(), rotated.len());
        assert_eq!(parse_exif(Some(&upright)).orientation, 1);
    }

    #[test]
    fn text_beyond_latin1_is_stored_as_utf8() {
        let block = set_exif_text(None, Some("Zoë"), Some("© 2026 雪"));
        let parsed = read_block(&block).expect("block");
        let copyright = find(&parsed.ifd0, TAG_COPYRIGHT).expect("copyright");
        assert_eq!(copyright.value, "© 2026 雪\0".as_bytes());
        let artist = find(&parsed.ifd0, TAG_ARTIST).expect("artist");
        assert_eq!(artist.value, [b'Z', b'o', 0xeb, 0]);
        assert!(!parsed.little_endian);
    }

    #[test]
    fn a_pointer_with_a_short_value_reads_as_no_ifd() {
        let mut block = vec![b'I', b'I', 42, 0, 8, 0, 0, 0, 1, 0];
        block.extend_from_slice(&[0x69, 0x87, 3, 0, 1, 0, 0, 0, 0x20, 0, 0, 0]);
        block.extend_from_slice(&[0, 0, 0, 0]);
        let parsed = read_block(&block).expect("block");
        assert_eq!(parsed.exif, [] as [Entry; 0]);
    }
}
