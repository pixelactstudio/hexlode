//! Format detection from the first bytes of a file.

use crate::bytes::{has_at, le32};
use crate::isobmff::{AVIF_BRANDS, HEIC_BRANDS, brands};
use crate::types::Format;

pub(crate) const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
pub(crate) const JXL_CONTAINER_SIGNATURE: [u8; 12] = [
    0, 0, 0, 0x0c, b'J', b'X', b'L', b' ', 0x0d, 0x0a, 0x87, 0x0a,
];
pub(crate) const JXL_CODESTREAM_SIGNATURE: [u8; 2] = [0xff, 0x0a];

/// The sizes of the BMP information headers the BMP decoder reads.
const BMP_INFO_HEADER_SIZES: [u32; 7] = [12, 40, 52, 56, 64, 108, 124];

/// The format of a file, from its signature. Returns `None` for anything else.
///
/// An ISOBMFF file is AVIF when its brands name AVIF, and HEIC when they name HEVC or plain HEIF.
pub fn sniff(bytes: &[u8]) -> Option<Format> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some(Format::Jpeg);
    }
    if bytes.starts_with(&PNG_SIGNATURE) {
        return Some(Format::Png);
    }
    if bytes.starts_with(b"RIFF") && has_at(bytes, 8, b"WEBP") {
        return Some(Format::Webp);
    }
    if bytes.starts_with(&JXL_CODESTREAM_SIGNATURE) || bytes.starts_with(&JXL_CONTAINER_SIGNATURE) {
        return Some(Format::Jxl);
    }
    if bytes.starts_with(b"qoif") {
        return Some(Format::Qoi);
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some(Format::Gif);
    }
    if bytes.starts_with(b"II*\0")
        || bytes.starts_with(b"MM\0*")
        || bytes.starts_with(b"II+\0")
        || bytes.starts_with(b"MM\0+")
    {
        return Some(Format::Tiff);
    }
    if bytes.starts_with(b"BM")
        && le32(bytes, 14).is_some_and(|size| BMP_INFO_HEADER_SIZES.contains(&size))
    {
        return Some(Format::Bmp);
    }
    let found = brands(bytes);
    if found.iter().any(|brand| AVIF_BRANDS.contains(&brand)) {
        return Some(Format::Avif);
    }
    if found.iter().any(|brand| HEIC_BRANDS.contains(&brand)) {
        return Some(Format::Heic);
    }
    None
}
