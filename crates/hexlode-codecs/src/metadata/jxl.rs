//! JPEG XL metadata: `Exif` and `xml ` boxes of the container. A bare codestream has none.

use super::{MetadataPart, Written};
use crate::bytes::{be32, be64, clamped, to_usize, usize_of};
use crate::error::CodecError;
use crate::sniff::JXL_CONTAINER_SIGNATURE;
use crate::types::{Format, Metadata};

pub(crate) struct JxlBox<'a> {
    pub kind: [u8; 4],
    pub data: &'a [u8],
}

/// The top-level boxes of a container.
pub(crate) fn boxes(bytes: &[u8]) -> Vec<JxlBox<'_>> {
    let mut found = Vec::new();
    let mut offset: usize = 0;
    while offset
        .checked_add(8)
        .is_some_and(|header| header <= bytes.len())
    {
        let (Some(size), Some(kind)) = (
            be32(bytes, offset),
            bytes
                .get(offset + 4..offset + 8)
                .and_then(|kind| <[u8; 4]>::try_from(kind).ok()),
        ) else {
            break;
        };
        let (header, size) = match size {
            0 => (8, bytes.len() - offset),
            1 => {
                let Some(large) = be64(bytes, offset + 8) else {
                    break;
                };
                (16, to_usize(large))
            }
            _ => (8, usize_of(size)),
        };
        found.push(JxlBox {
            kind,
            data: clamped(bytes, offset + header, offset.saturating_add(size)),
        });
        if size < header {
            break;
        }
        offset = offset.saturating_add(size);
    }
    found
}

pub(crate) fn is_container(bytes: &[u8]) -> bool {
    bytes.starts_with(&JXL_CONTAINER_SIGNATURE)
}

pub(crate) fn read(bytes: &[u8]) -> Metadata {
    let mut metadata = Metadata::default();
    if !is_container(bytes) {
        return metadata;
    }
    for found in boxes(bytes) {
        match &found.kind {
            b"Exif" => {
                if let Some(offset) = be32(found.data, 0) {
                    let start = 4usize.saturating_add(usize_of(offset));
                    metadata.exif = Some(clamped(found.data, start, found.data.len()).to_vec());
                }
            }
            b"xml " => metadata.xmp = Some(found.data.to_vec()),
            _ => {}
        }
    }
    metadata.normalized()
}

/// The codestream of a file: the whole file when it is bare, else the `jxlc` box or the joined
/// `jxlp` boxes.
fn codestream(bytes: &[u8]) -> Result<Vec<u8>, CodecError> {
    if !is_container(bytes) {
        return Ok(bytes.to_vec());
    }
    let found = boxes(bytes);
    if let Some(whole) = found.iter().find(|candidate| &candidate.kind == b"jxlc") {
        return Ok(whole.data.to_vec());
    }
    let parts: Vec<u8> = found
        .iter()
        .filter(|candidate| &candidate.kind == b"jxlp")
        .flat_map(|part| clamped(part.data, 4, part.data.len()).iter().copied())
        .collect();
    if parts.is_empty() {
        return Err(CodecError::corrupt(
            Format::Jxl,
            "the container has no codestream",
        ));
    }
    Ok(parts)
}

fn push_box(output: &mut Vec<u8>, kind: [u8; 4], parts: &[&[u8]]) {
    let length: usize = parts.iter().map(|part| part.len()).sum::<usize>() + 8;
    output.extend_from_slice(&(length as u32).to_be_bytes());
    output.extend_from_slice(&kind);
    for part in parts {
        output.extend_from_slice(part);
    }
}

/// Rewrites the file as a bare codestream, or as a container when there is EXIF or XMP to hold.
/// JPEG XL keeps its colour profile in the codestream, so a separate profile cannot be added.
pub(crate) fn write(bytes: &[u8], metadata: &Metadata) -> Result<Written, CodecError> {
    let dropped = if metadata.icc.is_some() {
        vec![MetadataPart::Icc]
    } else {
        Vec::new()
    };
    let stream = codestream(bytes)?;
    if metadata.exif.is_none() && metadata.xmp.is_none() {
        return Ok(Written {
            bytes: stream,
            dropped,
        });
    }
    if u32::try_from(stream.len() + 8).is_err() {
        return Err(CodecError::TooLarge(
            "the JPEG XL codestream is too large for a container box".into(),
        ));
    }
    let mut output = Vec::with_capacity(stream.len() + 64);
    output.extend_from_slice(&JXL_CONTAINER_SIGNATURE);
    push_box(
        &mut output,
        *b"ftyp",
        &[b"jxl ".as_slice(), [0u8; 4].as_slice(), b"jxl ".as_slice()],
    );
    if let Some(exif) = &metadata.exif {
        push_box(
            &mut output,
            *b"Exif",
            &[[0u8; 4].as_slice(), exif.as_slice()],
        );
    }
    if let Some(xmp) = &metadata.xmp {
        push_box(&mut output, *b"xml ", &[xmp.as_slice()]);
    }
    push_box(&mut output, *b"jxlc", &[stream.as_slice()]);
    Ok(Written {
        bytes: output,
        dropped,
    })
}
