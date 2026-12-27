//! HEIF metadata, for AVIF and HEIC files. EXIF and XMP live in items of the `meta` box, stored in
//! the file or in the box's `idat`, in one or more extents. They can be read, and removed or
//! shrunk in place, but not added.
//!
//! The colour profile is a property of the primary image, next to its codec settings. It is read
//! so other formats keep the colours, and left in place when the file is rewritten.

use std::collections::HashMap;

use super::{MetadataPart, Written};
use crate::bytes::{be16, be32, be64, clamped, find, to_usize, u8_at, usize_of};
use crate::error::CodecError;
use crate::isobmff::{self, BoxRange, child_boxes, item_properties, meta_children, read_sized};
use crate::types::{Format, Metadata};

/// More metadata items than any real file has; a file with more is refused.
const MAX_METADATA_ITEMS: usize = 64;
/// More extents per metadata item than any real file has; a file with more is refused.
const MAX_EXTENTS: usize = 1024;

/// The top-level boxes that hold the picture, or the frames of an animated one.
const PICTURE_BOXES: [&[u8; 4]; 4] = [b"ftyp", b"meta", b"mdat", b"moov"];

/// The picture alone: blanks every other top-level box, such as the `mpvd` box with the video of a
/// motion photo, and ends the file where its boxes end. The boxes keep their places, because the
/// picture's data is found by its offset in the file.
pub(crate) fn cut_attachments(bytes: &[u8]) -> Vec<u8> {
    let mut output = bytes.to_vec();
    let mut at = 0;
    while let (Some(size), Some(kind)) = (be32(&output, at), output.get(at + 4..at + 8)) {
        let is_picture = PICTURE_BOXES
            .iter()
            .any(|picture| kind == picture.as_slice());
        let (header, size) = match (size, be64(&output, at + 8)) {
            (0, _) => (8, output.len() - at),
            (1, Some(large)) => (16, to_usize(large)),
            _ => (8, usize_of(size)),
        };
        let end = at.saturating_add(size);
        if size < header || end > output.len() {
            // A picture box cut short is a damaged file, which stays as it is.
            if is_picture {
                return output;
            }
            break;
        }
        if !is_picture {
            output[at + 4..at + 8].copy_from_slice(b"free");
            output[at + header..end].fill(0);
        }
        at = end;
    }
    output.truncate(at);
    output
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Exif,
    Xmp,
}

/// Where a metadata item's bytes are, as offsets and lengths in the file, in order. `None` when
/// the item is built from other items.
struct Item {
    part: Part,
    ranges: Option<Vec<(usize, usize)>>,
}

impl Item {
    fn capacity(&self) -> usize {
        self.ranges
            .iter()
            .flatten()
            .map(|&(_, length)| length)
            .sum()
    }
}

fn cut_short(format: Format) -> CodecError {
    CodecError::corrupt(format, "the item locations are cut short")
}

/// The item ids of EXIF and XMP items, from `iinf`.
fn metadata_item_types(bytes: &[u8], iinf: &BoxRange) -> HashMap<u32, Part> {
    let mut types = HashMap::new();
    let Some(version) = u8_at(bytes, iinf.start) else {
        return types;
    };
    let entries_start = iinf.start + 4 + if version == 0 { 2 } else { 4 };
    for infe in child_boxes(bytes, entries_start, iinf.end) {
        if !infe.is(*b"infe") {
            continue;
        }
        let Some(version) = u8_at(bytes, infe.start).filter(|&version| version >= 2) else {
            continue;
        };
        let id_size: u8 = if version == 2 { 2 } else { 4 };
        let Some(id) =
            read_sized(bytes, infe.start + 4, id_size).and_then(|id| u32::try_from(id).ok())
        else {
            continue;
        };
        let type_at = infe.start + 4 + usize::from(id_size) + 2;
        match bytes.get(type_at..type_at + 4) {
            Some(b"Exif") => {
                types.insert(id, Part::Exif);
            }
            Some(b"mime") => {
                let content_type = find(bytes, 0, type_at + 4)
                    .map(|end| end + 1)
                    .and_then(|start| Some((start, find(bytes, 0, start)?)))
                    .map(|(start, end)| &bytes[start..end]);
                if content_type == Some(b"application/rdf+xml".as_slice()) {
                    types.insert(id, Part::Xmp);
                }
            }
            _ => {}
        }
    }
    types
}

fn valid_field_size(size: u8) -> bool {
    matches!(size, 0 | 2 | 4 | 8)
}

/// The EXIF and XMP items, read from `iinf` and `iloc`.
fn metadata_items(bytes: &[u8], format: Format) -> Result<Vec<Item>, CodecError> {
    let Some(children) = meta_children(bytes) else {
        return Ok(Vec::new());
    };
    let (Some(iinf), Some(iloc)) = (
        isobmff::find(&children, *b"iinf"),
        isobmff::find(&children, *b"iloc"),
    ) else {
        return Ok(Vec::new());
    };
    let idat = isobmff::find(&children, *b"idat");
    let types = metadata_item_types(bytes, iinf);

    let short = || cut_short(format);
    let version = u8_at(bytes, iloc.start).ok_or_else(short)?;
    let mut at = iloc.start + 4;
    let sizes = u8_at(bytes, at).ok_or_else(short)?;
    let more_sizes = u8_at(bytes, at + 1).ok_or_else(short)?;
    let offset_size = sizes >> 4;
    let length_size = sizes & 0xf;
    let base_offset_size = more_sizes >> 4;
    let index_size = if matches!(version, 1 | 2) {
        more_sizes & 0xf
    } else {
        0
    };
    if ![offset_size, length_size, base_offset_size, index_size]
        .into_iter()
        .all(valid_field_size)
    {
        return Err(CodecError::corrupt(
            format,
            "the item locations use an unknown field size",
        ));
    }
    at += 2;
    let wide = version >= 2;
    let read_id = |at: &mut usize| -> Result<u32, CodecError> {
        let id = if wide {
            be32(bytes, *at)
        } else {
            be16(bytes, *at).map(u32::from)
        };
        let id = id.ok_or_else(short)?;
        *at += if wide { 4 } else { 2 };
        Ok(id)
    };
    let read_field = |at: &mut usize, size: u8| -> Result<u64, CodecError> {
        let value = read_sized(bytes, *at, size).ok_or_else(short)?;
        *at += usize::from(size);
        Ok(value)
    };
    let item_count = read_id(&mut at)?;
    let extent_size = usize::from(index_size) + usize::from(offset_size) + usize::from(length_size);
    let mut items = Vec::new();
    for _ in 0..item_count {
        let id = read_id(&mut at)?;
        let mut construction = 0;
        if matches!(version, 1 | 2) {
            construction = read_field(&mut at, 2)? & 0xf;
        }
        read_field(&mut at, 2)?;
        let base = read_field(&mut at, base_offset_size)?;
        let extent_count = to_usize(read_field(&mut at, 2)?);
        let Some(&part) = types.get(&id) else {
            at = at.saturating_add(extent_count * extent_size);
            continue;
        };
        if extent_count > MAX_EXTENTS || items.len() == MAX_METADATA_ITEMS {
            return Err(CodecError::corrupt(
                format,
                "the file has too many metadata items",
            ));
        }
        let mut extents = Vec::with_capacity(extent_count);
        for _ in 0..extent_count {
            read_field(&mut at, index_size)?;
            let offset = read_field(&mut at, offset_size)?;
            let length = read_field(&mut at, length_size)?;
            extents.push((offset, length));
        }
        // Construction method 0 points into the file, 1 into idat, 2 into other items.
        let start = match (construction, idat) {
            (0, _) => Some(base),
            (1, Some(idat)) => base.checked_add(idat.start as u64),
            _ => None,
        };
        let ranges = start.map(|start| {
            extents
                .into_iter()
                .map(|(offset, length)| {
                    let begin = start.checked_add(offset).map_or(usize::MAX, to_usize);
                    (begin, to_usize(length))
                })
                .collect()
        });
        items.push(Item { part, ranges });
    }
    Ok(items)
}

/// Whether every range lies inside the file, and together they are no larger than it.
fn ranges_fit(bytes: &[u8], items: &[Item]) -> bool {
    let inside = items
        .iter()
        .flat_map(|item| item.ranges.iter().flatten())
        .all(|&(offset, length)| {
            offset
                .checked_add(length)
                .is_some_and(|end| end <= bytes.len())
        });
    let total = items
        .iter()
        .map(Item::capacity)
        .try_fold(0usize, usize::checked_add);
    inside && total.is_some_and(|total| total <= bytes.len())
}

/// The ICC profile in the primary image's `colr` property, when it has one.
fn colour_profile(bytes: &[u8]) -> Option<Vec<u8>> {
    let children = meta_children(bytes)?;
    let primary = isobmff::primary_item_id(bytes, &children)?;
    item_properties(bytes, &children, primary)
        .into_iter()
        .find(|property| {
            property.is(*b"colr")
                && matches!(
                    bytes.get(property.start..property.start + 4),
                    Some(b"prof" | b"rICC")
                )
        })
        .map(|colr| colr.payload(bytes))
        .filter(|payload| payload.len() > 4)
        .map(|payload| payload[4..].to_vec())
}

fn bytes_of(bytes: &[u8], ranges: &[(usize, usize)]) -> Vec<u8> {
    let mut data = Vec::new();
    for &(offset, length) in ranges {
        data.extend_from_slice(clamped(bytes, offset, offset.saturating_add(length)));
    }
    data
}

pub(crate) fn read(bytes: &[u8], format: Format) -> Result<Metadata, CodecError> {
    let items = metadata_items(bytes, format)?;
    if !ranges_fit(bytes, &items) {
        return Err(CodecError::corrupt(
            format,
            "a metadata item lies outside the file",
        ));
    }
    let mut metadata = Metadata::default();
    for item in &items {
        let Some(ranges) = &item.ranges else {
            continue;
        };
        let data = bytes_of(bytes, ranges);
        match item.part {
            Part::Exif => {
                let Some(offset) = be32(&data, 0) else {
                    continue;
                };
                let exif = clamped(
                    &data,
                    4usize.saturating_add(to_usize(u64::from(offset))),
                    data.len(),
                );
                // Items blanked by an earlier strip hold zeros, not a TIFF block.
                if matches!(exif.first(), Some(b'I' | b'M')) {
                    metadata.exif = Some(exif.to_vec());
                }
            }
            Part::Xmp => {
                let xmp = data.trim_ascii();
                if !xmp.is_empty() {
                    metadata.xmp = Some(xmp.to_vec());
                }
            }
        }
    }
    metadata.icc = colour_profile(bytes);
    Ok(metadata.normalized())
}

/// Writes `data` across the ranges in order and fills the rest with `filler`.
fn fill_item(output: &mut [u8], ranges: &[(usize, usize)], data: &[u8], filler: u8) {
    let mut written = 0;
    for &(offset, length) in ranges {
        let piece = clamped(data, written, written + length);
        output[offset..offset + piece.len()].copy_from_slice(piece);
        output[offset + piece.len()..offset + length].fill(filler);
        written += piece.len();
    }
}

/// Rewrites the EXIF and XMP items in place. A part with no item large enough is dropped, and so
/// is a colour profile other than the file's own.
pub(crate) fn write(
    bytes: &[u8],
    metadata: &Metadata,
    format: Format,
) -> Result<Written, CodecError> {
    let items = metadata_items(bytes, format)?;
    if items.iter().any(|item| item.ranges.is_none()) {
        return Err(CodecError::Unsupported {
            format,
            operation: "editing metadata built from other items",
        });
    }
    if !ranges_fit(bytes, &items) {
        return Err(CodecError::corrupt(
            format,
            "a metadata item lies outside the file",
        ));
    }
    let mut output = bytes.to_vec();
    let mut dropped = Vec::new();
    if metadata.icc.is_some() && colour_profile(bytes) != metadata.icc {
        dropped.push(MetadataPart::Icc);
    }
    for (part, name) in [
        (Part::Exif, MetadataPart::Exif),
        (Part::Xmp, MetadataPart::Xmp),
    ] {
        let (value, filler) = match part {
            Part::Exif => (
                metadata
                    .exif
                    .as_ref()
                    .map(|exif| [[0u8; 4].as_slice(), exif.as_slice()].concat()),
                0,
            ),
            Part::Xmp => (metadata.xmp.clone(), b' '),
        };
        let existing: Vec<&Item> = items.iter().filter(|item| item.part == part).collect();
        let target = value.as_ref().and_then(|value| {
            existing
                .iter()
                .position(|item| item.capacity() >= value.len())
        });
        if value.is_some() && target.is_none() {
            dropped.push(name);
        }
        for (index, item) in existing.iter().enumerate() {
            let data: &[u8] = match (&value, target) {
                (Some(value), Some(target)) if target == index => value.as_slice(),
                _ => &[],
            };
            fill_item(
                &mut output,
                item.ranges.as_deref().unwrap_or_default(),
                data,
                filler,
            );
        }
    }
    Ok(Written {
        bytes: output,
        dropped,
    })
}
