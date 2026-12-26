//! JPEG metadata: EXIF and XMP in APP1 segments, the ICC profile in numbered APP2 segments.

use super::{MetadataPart, Written};
use crate::bytes::{be16, clamped};
use crate::types::Metadata;

const EXIF_ID: &[u8] = b"Exif\0\0";
const XMP_ID: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const ICC_ID: &[u8] = b"ICC_PROFILE\0";
const MAX_SEGMENT_PAYLOAD: usize = 65_533;
const ICC_CHUNK: usize = MAX_SEGMENT_PAYLOAD - ICC_ID.len() - 2;

const APP0: u8 = 0xe0;
const APP1: u8 = 0xe1;
const APP2: u8 = 0xe2;
const APP14: u8 = 0xee;
const COMMENT: u8 = 0xfe;
const START_OF_SCAN: u8 = 0xda;

struct Segment {
    marker: u8,
    start: usize,
    end: usize,
}

/// The segments before the first scan, and where the scan starts.
fn segments(bytes: &[u8]) -> (Vec<Segment>, usize) {
    let mut found = Vec::new();
    let mut offset = 2;
    while offset + 4 <= bytes.len() && bytes[offset] == 0xff {
        let marker = bytes[offset + 1];
        if marker == START_OF_SCAN {
            break;
        }
        let length = be16(bytes, offset + 2).map_or(0, usize::from);
        let end = offset + 2 + length;
        found.push(Segment {
            marker,
            start: offset,
            end,
        });
        offset = end;
    }
    (found, offset)
}

/// Whether the image data is followed by the end marker. Markers in the header segments, such as
/// an EXIF thumbnail's, do not count.
pub(crate) fn has_end_marker(bytes: &[u8]) -> bool {
    bytes
        .get(segments(bytes).1..)
        .is_some_and(|data| data.windows(2).any(|pair| pair == [0xff, 0xd9]))
}

fn payload<'a>(bytes: &'a [u8], segment: &Segment) -> &'a [u8] {
    clamped(bytes, segment.start + 4, segment.end)
}

pub(crate) fn read(bytes: &[u8]) -> Metadata {
    let mut metadata = Metadata::default();
    let mut icc: Vec<(u8, &[u8])> = Vec::new();
    for segment in segments(bytes).0 {
        let data = payload(bytes, &segment);
        if segment.marker == APP1 && data.starts_with(EXIF_ID) {
            metadata.exif = Some(data[EXIF_ID.len()..].to_vec());
        } else if segment.marker == APP1 && data.starts_with(XMP_ID) {
            metadata.xmp = Some(data[XMP_ID.len()..].to_vec());
        } else if segment.marker == APP2 && data.starts_with(ICC_ID) {
            let index = data.get(ICC_ID.len()).copied().unwrap_or(0);
            icc.push((index, clamped(data, ICC_ID.len() + 2, data.len())));
        }
    }
    if !icc.is_empty() {
        icc.sort_by_key(|&(index, _)| index);
        metadata.icc = Some(
            icc.into_iter()
                .flat_map(|(_, data)| data.iter().copied())
                .collect(),
        );
    }
    metadata.normalized()
}

fn segment(marker: u8, payload: &[&[u8]]) -> Vec<u8> {
    let length: usize = payload.iter().map(|part| part.len()).sum::<usize>() + 2;
    let mut bytes = vec![0xff, marker, (length >> 8) as u8, length as u8];
    for part in payload {
        bytes.extend_from_slice(part);
    }
    bytes
}

/// Replaces the metadata segments. Keeps JFIF (APP0), Adobe (APP14) and every non-APP segment;
/// drops other APP segments and comments, which can hold names, places or captions.
pub(crate) fn write(bytes: &[u8], metadata: &Metadata) -> Written {
    let mut dropped = Vec::new();
    let (found, scan_start) = segments(bytes);
    let kept: Vec<&Segment> = found
        .iter()
        .filter(|segment| {
            segment.marker == APP0
                || segment.marker == APP14
                || (segment.marker < APP0 && segment.marker != COMMENT)
        })
        .collect();
    let mut inserted: Vec<Vec<u8>> = Vec::new();
    if let Some(exif) = &metadata.exif {
        if EXIF_ID.len() + exif.len() <= MAX_SEGMENT_PAYLOAD {
            inserted.push(segment(APP1, &[EXIF_ID, exif.as_slice()]));
        } else {
            dropped.push(MetadataPart::Exif);
        }
    }
    if let Some(xmp) = &metadata.xmp {
        if XMP_ID.len() + xmp.len() <= MAX_SEGMENT_PAYLOAD {
            inserted.push(segment(APP1, &[XMP_ID, xmp.as_slice()]));
        } else {
            dropped.push(MetadataPart::Xmp);
        }
    }
    if let Some(icc) = &metadata.icc {
        let count = icc.len().div_ceil(ICC_CHUNK);
        if let Ok(count) = u8::try_from(count) {
            for (index, data) in icc.chunks(ICC_CHUNK).enumerate() {
                let numbers = [index as u8 + 1, count];
                inserted.push(segment(APP2, &[ICC_ID, numbers.as_slice(), data]));
            }
        } else {
            dropped.push(MetadataPart::Icc);
        }
    }
    let slice = |segment: &&Segment| clamped(bytes, segment.start, segment.end);
    let mut output = Vec::with_capacity(bytes.len() + inserted.iter().map(Vec::len).sum::<usize>());
    output.extend_from_slice(clamped(bytes, 0, 2));
    for segment in kept.iter().filter(|segment| segment.marker == APP0) {
        output.extend_from_slice(slice(segment));
    }
    for part in &inserted {
        output.extend_from_slice(part);
    }
    for segment in kept.iter().filter(|segment| segment.marker != APP0) {
        output.extend_from_slice(slice(segment));
    }
    output.extend_from_slice(clamped(bytes, scan_start, bytes.len()));
    Written {
        bytes: output,
        dropped,
    }
}
