//! The box structure of ISOBMFF files: HEIF, and the HEIC and AVIF files built on it. Boxes are
//! found by offset, so callers can read or patch their payloads in place.

use std::collections::{HashMap, HashSet};

use crate::bytes::{be16, be32, be64, to_usize, u8_at};

/// More extents per item than any real file has; an item with more is left unlocated.
#[cfg(feature = "heic")]
const MAX_ITEM_EXTENTS: usize = 1024;

/// A box, by the range of its payload after the size and type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct BoxRange {
    pub kind: [u8; 4],
    pub start: usize,
    pub end: usize,
}

impl BoxRange {
    pub fn is(&self, kind: [u8; 4]) -> bool {
        self.kind == kind
    }

    pub fn payload<'a>(&self, bytes: &'a [u8]) -> &'a [u8] {
        crate::bytes::clamped(bytes, self.start, self.end)
    }
}

/// AVIF brands. A file naming one of these is AVIF, whatever else it names.
pub(crate) const AVIF_BRANDS: [&[u8; 4]; 2] = [b"avif", b"avis"];

/// HEVC-coded HEIF brands, then the generic HEIF brands for files that only name those.
pub(crate) const HEIC_BRANDS: [&[u8; 4]; 8] = [
    b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1",
];

/// The boxes between `start` and `end`. Stops at a box that is too small to hold its header.
pub(crate) fn child_boxes(bytes: &[u8], start: usize, end: usize) -> Vec<BoxRange> {
    let end = end.min(bytes.len());
    let mut found = Vec::new();
    let mut offset = start;
    while offset.checked_add(8).is_some_and(|header| header <= end) {
        let (Some(size), Some(kind)) = (be32(bytes, offset), kind_at(bytes, offset + 4)) else {
            break;
        };
        let (payload_start, box_end) = match size {
            0 => (offset + 8, end),
            1 => {
                let Some(large) = be64(bytes, offset + 8) else {
                    break;
                };
                if offset + 16 > end || large < 16 {
                    break;
                }
                (offset + 16, offset.saturating_add(to_usize(large)))
            }
            2..8 => break,
            _ => (offset + 8, offset.saturating_add(to_usize(u64::from(size)))),
        };
        found.push(BoxRange {
            kind,
            start: payload_start,
            end: box_end.min(end),
        });
        offset = box_end;
    }
    found
}

fn kind_at(bytes: &[u8], at: usize) -> Option<[u8; 4]> {
    bytes.get(at..at.checked_add(4)?)?.try_into().ok()
}

/// The major and compatible brands of the leading `ftyp` box, or none without one.
pub(crate) fn brands(bytes: &[u8]) -> Vec<[u8; 4]> {
    if bytes.len() < 16 || kind_at(bytes, 4) != Some(*b"ftyp") {
        return Vec::new();
    }
    let size = be32(bytes, 0).map_or(0, |size| to_usize(u64::from(size)).min(bytes.len()));
    let mut found: Vec<[u8; 4]> = kind_at(bytes, 8).into_iter().collect();
    let mut at = 16;
    while at + 4 <= size {
        if let Some(brand) = kind_at(bytes, at) {
            found.push(brand);
        }
        at += 4;
    }
    found
}

/// The children of the top-level `meta` box, which follow its version and flags.
pub(crate) fn meta_children(bytes: &[u8]) -> Option<Vec<BoxRange>> {
    let meta = child_boxes(bytes, 0, bytes.len())
        .into_iter()
        .find(|found| found.is(*b"meta"))?;
    Some(child_boxes(bytes, meta.start.saturating_add(4), meta.end))
}

pub(crate) fn find(children: &[BoxRange], kind: [u8; 4]) -> Option<&BoxRange> {
    children.iter().find(|child| child.is(kind))
}

/// The item `pitm` names as the primary image.
pub(crate) fn primary_item_id(bytes: &[u8], children: &[BoxRange]) -> Option<u32> {
    let pitm = find(children, *b"pitm")?;
    if u8_at(bytes, pitm.start)? == 0 {
        be16(bytes, pitm.start + 4).map(u32::from)
    } else {
        be32(bytes, pitm.start + 4)
    }
}

/// An unsigned field of 0, 2, 4 or 8 bytes, as `iloc` stores offsets and lengths.
pub(crate) fn read_sized(bytes: &[u8], at: usize, size: u8) -> Option<u64> {
    match size {
        0 => Some(0),
        2 => be16(bytes, at).map(u64::from),
        4 => be32(bytes, at).map(u64::from),
        8 => be64(bytes, at),
        _ => None,
    }
}

/// An item's properties from `iprp`, in the order `ipma` lists them.
pub(crate) fn item_properties(bytes: &[u8], children: &[BoxRange], item_id: u32) -> Vec<BoxRange> {
    properties_of(bytes, children, &HashSet::from([item_id]))
        .remove(&item_id)
        .unwrap_or_default()
}

/// The properties of each item in `items`, from `iprp`, each in the order `ipma` lists them.
/// Items without properties are left out.
pub(crate) fn properties_of(
    bytes: &[u8],
    children: &[BoxRange],
    items: &HashSet<u32>,
) -> HashMap<u32, Vec<BoxRange>> {
    let mut found: HashMap<u32, Vec<BoxRange>> = HashMap::new();
    let Some(iprp) = find(children, *b"iprp") else {
        return found;
    };
    let boxes = child_boxes(bytes, iprp.start, iprp.end);
    let Some(ipco) = find(&boxes, *b"ipco") else {
        return found;
    };
    let properties = child_boxes(bytes, ipco.start, ipco.end);
    for ipma in boxes.iter().filter(|candidate| candidate.is(*b"ipma")) {
        read_ipma(bytes, ipma, &properties, &mut |id, property| {
            if items.contains(&id) {
                found.entry(id).or_default().push(property);
            }
        });
    }
    found
}

fn read_ipma(
    bytes: &[u8],
    ipma: &BoxRange,
    properties: &[BoxRange],
    found: &mut impl FnMut(u32, BoxRange),
) -> Option<()> {
    let version = u8_at(bytes, ipma.start)?;
    let wide_index = u8_at(bytes, ipma.start + 3)? & 1 == 1;
    let mut at = ipma.start + 4;
    let entries = be32(bytes, at)?;
    at += 4;
    let mut entry = 0;
    while entry < entries && at < ipma.end {
        let id = if version < 1 {
            at += 2;
            u32::from(be16(bytes, at - 2)?)
        } else {
            at += 4;
            be32(bytes, at - 4)?
        };
        let count = u8_at(bytes, at)?;
        at += 1;
        for _ in 0..count {
            let (index, step) = if wide_index {
                (be16(bytes, at)? & 0x7fff, 2)
            } else {
                (u16::from(u8_at(bytes, at)? & 0x7f), 1)
            };
            at += step;
            if index == 0 {
                continue;
            }
            if let Some(property) = properties.get(usize::from(index) - 1) {
                found(id, *property);
            }
        }
        entry += 1;
    }
    Some(())
}

/// A ratio of two box fields rounded to the nearest whole number, as a size in pixels. A zero
/// denominator counts as one.
pub(crate) fn rounded_ratio(numerator: u32, denominator: u32) -> u32 {
    (f64::from(numerator) / f64::from(denominator.max(1)) + 0.5).floor() as u32
}

/// The type of each item in `items`, from the `infe` entries of `iinf`.
#[cfg(feature = "heic")]
pub(crate) fn item_types(
    bytes: &[u8],
    children: &[BoxRange],
    items: &HashSet<u32>,
) -> HashMap<u32, [u8; 4]> {
    let mut found = HashMap::new();
    let Some(iinf) = find(children, *b"iinf") else {
        return found;
    };
    let Some(version) = u8_at(bytes, iinf.start) else {
        return found;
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
        if items.contains(&id)
            && type_at + 4 <= infe.end
            && let Some(kind) = kind_at(bytes, type_at)
        {
            found.entry(id).or_insert(kind);
        }
    }
    found
}

/// Calls `visit` with the source item and the target items of every `kind` reference in `iref`.
#[cfg(feature = "heic")]
pub(crate) fn for_each_reference(
    bytes: &[u8],
    children: &[BoxRange],
    kind: [u8; 4],
    mut visit: impl FnMut(u32, &[u32]),
) {
    let Some(iref) = find(children, *b"iref") else {
        return;
    };
    let Some(version) = u8_at(bytes, iref.start) else {
        return;
    };
    let id_size: u8 = if version == 0 { 2 } else { 4 };
    let step = usize::from(id_size);
    let read_id = |at: usize, end: usize| {
        at.checked_add(step)
            .filter(|&next| next <= end)
            .and_then(|_| read_sized(bytes, at, id_size))
            .and_then(|id| u32::try_from(id).ok())
    };
    for reference in child_boxes(bytes, iref.start + 4, iref.end) {
        if !reference.is(kind) {
            continue;
        }
        let Some(from) = read_id(reference.start, reference.end) else {
            continue;
        };
        let Some(count) = be16(bytes, reference.start + step) else {
            continue;
        };
        let first = reference.start + step + 2;
        let to: Option<Vec<u32>> = (0..usize::from(count))
            .map(|index| read_id(first + index * step, reference.end))
            .collect();
        if let Some(to) = to {
            visit(from, &to);
        }
    }
}

/// The items that the first `kind` reference from `from` points to, or none.
#[cfg(feature = "heic")]
pub(crate) fn references_from(
    bytes: &[u8],
    children: &[BoxRange],
    kind: [u8; 4],
    from: u32,
) -> Vec<u32> {
    let mut found = None;
    for_each_reference(bytes, children, kind, |source, targets| {
        if source == from && found.is_none() {
            found = Some(targets.to_vec());
        }
    });
    found.unwrap_or_default()
}

/// Where the bytes of each item in `items` are in the file, as offset and length ranges in order.
/// An item stored in the file (construction method 0) or in `idat` (method 1) is located when all
/// its extents lie inside; any other item is left out.
#[cfg(feature = "heic")]
pub(crate) fn item_locations(
    bytes: &[u8],
    children: &[BoxRange],
    items: &HashSet<u32>,
) -> HashMap<u32, Vec<(usize, usize)>> {
    let mut found = HashMap::new();
    if let Some(iloc) = find(children, *b"iloc") {
        read_iloc(bytes, iloc, find(children, *b"idat"), items, &mut found);
    }
    found
}

#[cfg(feature = "heic")]
fn read_iloc(
    bytes: &[u8],
    iloc: &BoxRange,
    idat: Option<&BoxRange>,
    items: &HashSet<u32>,
    found: &mut HashMap<u32, Vec<(usize, usize)>>,
) -> Option<()> {
    // Fields are read from the box alone, so a count that runs past it stops at its end.
    let data = iloc.payload(bytes);
    let version = u8_at(data, 0)?;
    let sizes = u8_at(data, 4)?;
    let more_sizes = u8_at(data, 5)?;
    let (offset_size, length_size, base_size) = (sizes >> 4, sizes & 0xf, more_sizes >> 4);
    let index_size = if matches!(version, 1 | 2) {
        more_sizes & 0xf
    } else {
        0
    };
    if ![offset_size, length_size, base_size, index_size]
        .into_iter()
        .all(|size| matches!(size, 0 | 2 | 4 | 8))
    {
        return None;
    }
    let extent_size = usize::from(index_size) + usize::from(offset_size) + usize::from(length_size);
    let id_size: u8 = if version < 2 { 2 } else { 4 };
    let mut at = 6;
    let count = read_field(data, &mut at, id_size)?;
    let mut seen = HashSet::new();
    // Each entry takes at least six bytes, so the loop ends with the box.
    for _ in 0..count {
        let id = u32::try_from(read_field(data, &mut at, id_size)?).ok()?;
        let construction = if matches!(version, 1 | 2) {
            read_field(data, &mut at, 2)? & 0xf
        } else {
            0
        };
        let reference = read_field(data, &mut at, 2)?;
        let base = read_field(data, &mut at, base_size)?;
        let extent_count = to_usize(read_field(data, &mut at, 2)?);
        let extents_end = at.checked_add(extent_count.checked_mul(extent_size)?)?;
        if extents_end > data.len() {
            return None;
        }
        // Only the first entry of a wanted item is read; every other entry is stepped over.
        if !items.contains(&id) || !seen.insert(id) || extent_count > MAX_ITEM_EXTENTS {
            at = extents_end;
            continue;
        }
        let mut extents = Vec::with_capacity(extent_count);
        for _ in 0..extent_count {
            read_field(data, &mut at, index_size)?;
            let offset = read_field(data, &mut at, offset_size)?;
            let length = read_field(data, &mut at, length_size)?;
            extents.push((offset, length));
        }
        // Method 0 points into this file (data reference 0), 1 into `idat`.
        let (start, end) = match (construction, reference, idat) {
            (0, 0, _) => (Some(base), bytes.len()),
            (1, _, Some(idat)) => (base.checked_add(idat.start as u64), idat.end),
            _ => continue,
        };
        let Some(start) = start else {
            continue;
        };
        let ranges: Option<Vec<(usize, usize)>> = extents
            .into_iter()
            .map(|(offset, length)| {
                let begin = to_usize(start.checked_add(offset)?);
                let length = to_usize(length);
                // A length of 0 means "to the end of the file", which no image item uses.
                (length > 0 && begin.checked_add(length)? <= end).then_some((begin, length))
            })
            .collect();
        if let Some(ranges) = ranges {
            found.insert(id, ranges);
        }
    }
    Some(())
}

/// A field of `size` bytes at `at`, moving `at` past it.
#[cfg(feature = "heic")]
fn read_field(data: &[u8], at: &mut usize, size: u8) -> Option<u64> {
    let value = read_sized(data, *at, size)?;
    *at += usize::from(size);
    Some(value)
}
