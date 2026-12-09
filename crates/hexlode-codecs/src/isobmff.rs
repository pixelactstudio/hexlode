//! The box structure of ISOBMFF files: HEIF, and the HEIC and AVIF files built on it. Boxes are
//! found by offset, so callers can read or patch their payloads in place.

use crate::bytes::{be16, be32, be64, to_usize, u8_at};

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

pub(crate) fn find<'a>(children: &'a [BoxRange], kind: [u8; 4]) -> Option<&'a BoxRange> {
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
    let Some(iprp) = find(children, *b"iprp") else {
        return Vec::new();
    };
    let boxes = child_boxes(bytes, iprp.start, iprp.end);
    let Some(ipco) = find(&boxes, *b"ipco") else {
        return Vec::new();
    };
    let properties = child_boxes(bytes, ipco.start, ipco.end);
    let mut found = Vec::new();
    for ipma in boxes.iter().filter(|candidate| candidate.is(*b"ipma")) {
        read_ipma(bytes, ipma, item_id, &properties, &mut found);
    }
    found
}

fn read_ipma(
    bytes: &[u8],
    ipma: &BoxRange,
    item_id: u32,
    properties: &[BoxRange],
    found: &mut Vec<BoxRange>,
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
            if id != item_id || index == 0 {
                continue;
            }
            if let Some(property) = properties.get(usize::from(index) - 1) {
                found.push(*property);
            }
        }
        entry += 1;
    }
    Some(())
}
