//! PNG metadata: `eXIf`, a compressed `iCCP` profile and XMP in an `iTXt` chunk.

use super::Written;
use crate::bytes::{be32, clamped, find, usize_of};
use crate::error::CodecError;
use crate::types::{Format, Metadata};

const XMP_KEYWORD: &[u8] = b"XML:com.adobe.xmp";
/// Chunks a rewrite removes: text and timestamps can hold anything.
const METADATA_CHUNKS: [&[u8; 4]; 6] = [b"eXIf", b"iCCP", b"iTXt", b"tEXt", b"zTXt", b"tIME"];
/// The largest profile or XMP packet a compressed chunk may inflate to.
const MAX_INFLATED: usize = 64 * 1024 * 1024;

struct Chunk {
    kind: [u8; 4],
    start: usize,
    end: usize,
}

fn chunks(bytes: &[u8]) -> Vec<Chunk> {
    let mut found = Vec::new();
    let mut offset: usize = 8;
    while offset
        .checked_add(12)
        .is_some_and(|header| header <= bytes.len())
    {
        let (Some(length), Some(kind)) = (be32(bytes, offset), bytes.get(offset + 4..offset + 8))
        else {
            break;
        };
        let Ok(kind) = <[u8; 4]>::try_from(kind) else {
            break;
        };
        let end = offset.saturating_add(12).saturating_add(usize_of(length));
        found.push(Chunk {
            kind,
            start: offset,
            end,
        });
        offset = end;
        if &kind == b"IEND" {
            break;
        }
    }
    found
}

fn data<'a>(bytes: &'a [u8], chunk: &Chunk) -> &'a [u8] {
    clamped(bytes, chunk.start + 8, chunk.end.saturating_sub(4))
}

fn inflate(compressed: &[u8]) -> Option<Vec<u8>> {
    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(compressed, MAX_INFLATED).ok()
}

pub(crate) fn read(bytes: &[u8]) -> Metadata {
    let mut metadata = Metadata::default();
    for chunk in chunks(bytes) {
        let data = data(bytes, &chunk);
        match &chunk.kind {
            b"eXIf" => metadata.exif = Some(data.to_vec()),
            b"iCCP" => {
                if let Some(icc) = find(data, 0, 0)
                    .and_then(|name_end| inflate(clamped(data, name_end + 2, data.len())))
                {
                    metadata.icc = Some(icc);
                }
            }
            b"iTXt" => {
                if let Some(xmp) = read_xmp(data) {
                    metadata.xmp = Some(xmp);
                }
            }
            _ => {}
        }
    }
    metadata.normalized()
}

/// The XMP packet of an `iTXt` chunk, or `None` for other text.
fn read_xmp(data: &[u8]) -> Option<Vec<u8>> {
    let keyword_end = find(data, 0, 0)?;
    if data.get(..keyword_end) != Some(XMP_KEYWORD) {
        return None;
    }
    let compressed = data.get(keyword_end + 1) == Some(&1);
    let language_end = find(data, 0, keyword_end + 3)?;
    let translated_end = find(data, 0, language_end + 1)?;
    let text = clamped(data, translated_end + 1, data.len());
    if compressed {
        inflate(text)
    } else {
        Some(text.to_vec())
    }
}

fn chunk(kind: [u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let length: usize = parts.iter().map(|part| part.len()).sum();
    let mut bytes = Vec::with_capacity(length + 12);
    bytes.extend_from_slice(&(length as u32).to_be_bytes());
    bytes.extend_from_slice(&kind);
    for part in parts {
        bytes.extend_from_slice(part);
    }
    let crc = crc32fast::hash(&bytes[4..]);
    bytes.extend_from_slice(&crc.to_be_bytes());
    bytes
}

/// Replaces the metadata chunks after `IHDR`. Text chunks and timestamps are removed, and `sRGB`
/// too when a profile is written.
pub(crate) fn write(bytes: &[u8], metadata: &Metadata) -> Result<Written, CodecError> {
    let all = chunks(bytes);
    let Some((header, rest)) = all.split_first() else {
        return Err(CodecError::corrupt(Format::Png, "the file has no chunks"));
    };
    let mut inserted: Vec<Vec<u8>> = Vec::new();
    if let Some(icc) = &metadata.icc {
        let compressed = miniz_oxide::deflate::compress_to_vec_zlib(icc, 6);
        inserted.push(chunk(
            *b"iCCP",
            &[b"ICC profile\0\0".as_slice(), compressed.as_slice()],
        ));
    }
    if let Some(exif) = &metadata.exif {
        inserted.push(chunk(*b"eXIf", &[exif.as_slice()]));
    }
    if let Some(xmp) = &metadata.xmp {
        inserted.push(chunk(
            *b"iTXt",
            &[XMP_KEYWORD, [0u8; 5].as_slice(), xmp.as_slice()],
        ));
    }
    let keep = rest.iter().filter(|chunk| {
        if &chunk.kind == b"sRGB" {
            return metadata.icc.is_none();
        }
        !METADATA_CHUNKS.contains(&&chunk.kind)
    });
    let mut output = Vec::with_capacity(bytes.len() + inserted.iter().map(Vec::len).sum::<usize>());
    output.extend_from_slice(clamped(bytes, 0, header.end));
    for part in &inserted {
        output.extend_from_slice(part);
    }
    for chunk in keep {
        output.extend_from_slice(clamped(bytes, chunk.start, chunk.end));
    }
    Ok(Written {
        bytes: output,
        dropped: Vec::new(),
    })
}
