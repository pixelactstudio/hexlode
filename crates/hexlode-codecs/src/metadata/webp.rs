//! WebP metadata: `EXIF`, `XMP ` and `ICCP` chunks, announced by flags in `VP8X`.

use super::Written;
use crate::bytes::{clamped, le16, le24, le32, usize_of};
use crate::error::CodecError;
use crate::types::{Format, Metadata};

const ICC_FLAG: u8 = 0x20;
const ALPHA_FLAG: u8 = 0x10;
const EXIF_FLAG: u8 = 0x08;
const XMP_FLAG: u8 = 0x04;
const ANIMATION_FLAG: u8 = 0x02;
/// The chunks that make up the picture. Any other chunk can hold anything, so a rewrite drops it.
const IMAGE_CHUNKS: [&[u8; 4]; 5] = [b"ALPH", b"ANIM", b"ANMF", b"VP8 ", b"VP8L"];

struct Chunk<'a> {
    kind: [u8; 4],
    data: &'a [u8],
}

fn chunks(bytes: &[u8]) -> Vec<Chunk<'_>> {
    let mut found = Vec::new();
    let mut offset: usize = 12;
    while offset
        .checked_add(8)
        .is_some_and(|header| header <= bytes.len())
    {
        let (Some(kind), Some(length)) = (
            bytes
                .get(offset..offset + 4)
                .and_then(|kind| <[u8; 4]>::try_from(kind).ok()),
            le32(bytes, offset + 4).map(usize_of),
        ) else {
            break;
        };
        let start = offset + 8;
        found.push(Chunk {
            kind,
            data: clamped(bytes, start, start.saturating_add(length)),
        });
        offset = start.saturating_add(length).saturating_add(length % 2);
    }
    found
}

pub(crate) fn read(bytes: &[u8]) -> Metadata {
    let mut metadata = Metadata::default();
    for chunk in chunks(bytes) {
        match &chunk.kind {
            b"EXIF" => {
                let exif = chunk.data.strip_prefix(b"Exif\0\0").unwrap_or(chunk.data);
                metadata.exif = Some(exif.to_vec());
            }
            b"XMP " => metadata.xmp = Some(chunk.data.to_vec()),
            b"ICCP" => metadata.icc = Some(chunk.data.to_vec()),
            _ => {}
        }
    }
    metadata.normalized()
}

struct Canvas {
    width: u32,
    height: u32,
    alpha: bool,
    animated: bool,
}

fn canvas_of(all: &[Chunk<'_>], image: &[&Chunk<'_>]) -> Result<Canvas, CodecError> {
    let short = || CodecError::corrupt(Format::Webp, "an image chunk is too short");
    if let Some(vp8x) = all.iter().find(|chunk| &chunk.kind == b"VP8X") {
        let flags = *vp8x.data.first().ok_or_else(short)?;
        return Ok(Canvas {
            width: le24(vp8x.data, 4).ok_or_else(short)? + 1,
            height: le24(vp8x.data, 7).ok_or_else(short)? + 1,
            alpha: flags & ALPHA_FLAG != 0,
            animated: flags & ANIMATION_FLAG != 0,
        });
    }
    if let Some(vp8l) = image.iter().find(|chunk| &chunk.kind == b"VP8L") {
        let bits = le32(vp8l.data, 1).ok_or_else(short)?;
        return Ok(Canvas {
            width: (bits & 0x3fff) + 1,
            height: ((bits >> 14) & 0x3fff) + 1,
            alpha: (bits >> 28) & 1 == 1,
            animated: false,
        });
    }
    let Some(vp8) = image.iter().find(|chunk| &chunk.kind == b"VP8 ") else {
        return Err(CodecError::corrupt(
            Format::Webp,
            "the file has no image data",
        ));
    };
    Ok(Canvas {
        width: u32::from(le16(vp8.data, 6).ok_or_else(short)? & 0x3fff),
        height: u32::from(le16(vp8.data, 8).ok_or_else(short)? & 0x3fff),
        alpha: image.iter().any(|chunk| &chunk.kind == b"ALPH"),
        animated: false,
    })
}

fn chunk(output: &mut Vec<u8>, kind: [u8; 4], data: &[u8]) {
    output.extend_from_slice(&kind);
    output.extend_from_slice(&(data.len() as u32).to_le_bytes());
    output.extend_from_slice(data);
    if data.len() % 2 == 1 {
        output.push(0);
    }
}

/// Rewrites the file with the metadata chunks replaced and the `VP8X` flags to match. Animated
/// files keep their frames.
pub(crate) fn write(bytes: &[u8], metadata: &Metadata) -> Result<Written, CodecError> {
    let all = chunks(bytes);
    let image: Vec<&Chunk<'_>> = all
        .iter()
        .filter(|chunk| IMAGE_CHUNKS.contains(&&chunk.kind))
        .collect();
    let canvas = canvas_of(&all, &image)?;
    let needs_extended =
        !metadata.is_empty() || canvas.animated || image.iter().any(|chunk| &chunk.kind == b"ALPH");
    let mut body = Vec::with_capacity(bytes.len() + 64);
    body.extend_from_slice(b"WEBP");
    if needs_extended {
        let flag = |present: bool, bit: u8| if present { bit } else { 0 };
        let mut header = [0u8; 10];
        header[0] = flag(metadata.icc.is_some(), ICC_FLAG)
            | flag(canvas.alpha, ALPHA_FLAG)
            | flag(metadata.exif.is_some(), EXIF_FLAG)
            | flag(metadata.xmp.is_some(), XMP_FLAG)
            | flag(canvas.animated, ANIMATION_FLAG);
        header[4..7].copy_from_slice(&canvas.width.saturating_sub(1).to_le_bytes()[..3]);
        header[7..10].copy_from_slice(&canvas.height.saturating_sub(1).to_le_bytes()[..3]);
        chunk(&mut body, *b"VP8X", &header);
    }
    if let Some(icc) = &metadata.icc {
        chunk(&mut body, *b"ICCP", icc);
    }
    for part in &image {
        chunk(&mut body, part.kind, part.data);
    }
    if let Some(exif) = &metadata.exif {
        chunk(&mut body, *b"EXIF", exif);
    }
    if let Some(xmp) = &metadata.xmp {
        chunk(&mut body, *b"XMP ", xmp);
    }
    let mut output = Vec::with_capacity(body.len() + 8);
    output.extend_from_slice(b"RIFF");
    output.extend_from_slice(&(body.len() as u32).to_le_bytes());
    output.extend_from_slice(&body);
    Ok(Written {
        bytes: output,
        dropped: Vec::new(),
    })
}
