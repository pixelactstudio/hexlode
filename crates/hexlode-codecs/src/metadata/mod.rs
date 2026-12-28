//! Reads, strips and sets EXIF, XMP and ICC metadata in place, without re-encoding the image.
//!
//! Each format keeps its metadata where the web app does: JPEG in APP segments, PNG in chunks,
//! WebP in RIFF chunks, JPEG XL in container boxes, and AVIF and HEIC in items of the `meta` box.
//! QOI holds none. GIF, BMP and TIFF are read without metadata and cannot be edited.

pub(crate) mod exif;
mod heif;
pub(crate) mod jpeg;
mod jxl;
mod png;
mod strip;
mod webp;

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

pub use exif::{ExifSummary, Location, parse_exif, set_exif_orientation};
pub use strip::{StripKeep, StripMode, stripped};

use crate::error::CodecError;
use crate::sniff::sniff;
use crate::types::{Format, Metadata};

/// The longest artist or copyright text Set copyright accepts, in characters.
pub const MAX_FIELD_LENGTH: usize = 200;

/// One kind of metadata.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MetadataPart {
    Exif,
    Xmp,
    Icc,
}

/// A file rewritten with new metadata, and the parts its format could not hold. The engine
/// reports a warning for each dropped part.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Written {
    pub bytes: Vec<u8>,
    pub dropped: Vec<MetadataPart>,
}

/// The settings of the Set copyright / author node. Empty fields leave the file's value as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MetadataFields {
    pub artist: String,
    pub copyright: String,
}

fn unknown_format() -> CodecError {
    CodecError::Corrupt("the file is not an image in a supported format".into())
}

/// The metadata of a file. HEIC files report an upright EXIF orientation, because their decoder
/// applies the rotation stored in the container.
pub fn read(bytes: &[u8]) -> Result<Metadata, CodecError> {
    let format = sniff(bytes).ok_or_else(unknown_format)?;
    match format {
        // The header turns JPEG XL orientation upright when the decoder applies it.
        Format::Jxl => crate::header::inspect(bytes).map(|inspected| inspected.metadata),
        _ => read_as(format, bytes),
    }
}

pub(crate) fn read_as(format: Format, bytes: &[u8]) -> Result<Metadata, CodecError> {
    match format {
        Format::Jpeg => Ok(jpeg::read(bytes)),
        Format::Png => Ok(png::read(bytes)),
        Format::Webp => Ok(webp::read(bytes)),
        Format::Jxl => Ok(jxl::read(bytes)),
        Format::Avif => heif::read(bytes, format),
        Format::Heic => {
            // HEIC rotation lives in `irot` and `imir`, which decoding applies. Phones also write
            // the EXIF tag, which must not turn the pixels a second time.
            let mut metadata = heif::read(bytes, format)?;
            metadata.exif = metadata
                .exif
                .map(|block| exif::with_upright_orientation(&block));
            Ok(metadata)
        }
        Format::Qoi | Format::Gif | Format::Bmp | Format::Tiff => Ok(Metadata::default()),
    }
}

/// Returns the file with its metadata replaced by `metadata`, without re-encoding the image.
pub fn write(bytes: &[u8], metadata: &Metadata) -> Result<Written, CodecError> {
    let format = sniff(bytes).ok_or_else(unknown_format)?;
    write_as(format, bytes, metadata)
}

pub(crate) fn write_as(
    format: Format,
    bytes: &[u8],
    metadata: &Metadata,
) -> Result<Written, CodecError> {
    let metadata = metadata.normalized();
    match format {
        Format::Jpeg => Ok(jpeg::write(bytes, &metadata)),
        Format::Png => png::write(bytes, &metadata),
        Format::Webp => webp::write(bytes, &metadata),
        Format::Jxl => jxl::write(bytes, &metadata),
        Format::Avif | Format::Heic => heif::write(bytes, &metadata, format),
        Format::Qoi => Ok(Written {
            bytes: bytes.to_vec(),
            dropped: metadata.parts(),
        }),
        Format::Gif | Format::Bmp | Format::Tiff => Err(CodecError::Unsupported {
            format,
            operation: "editing metadata",
        }),
    }
}

/// The file without what is attached to its picture, such as the video of a motion photo, which
/// has metadata of its own. PNG, WebP and JPEG XL need nothing here: writing their metadata copies
/// only the picture.
fn cut_attachments(format: Format, bytes: &[u8]) -> Cow<'_, [u8]> {
    match format {
        Format::Jpeg => jpeg::cut_attachments(bytes),
        Format::Avif | Format::Heic => Cow::Owned(heif::cut_attachments(bytes)),
        Format::Png
        | Format::Webp
        | Format::Jxl
        | Format::Qoi
        | Format::Gif
        | Format::Bmp
        | Format::Tiff => Cow::Borrowed(bytes),
    }
}

/// Removes metadata in place by the rules of the Strip metadata node, and what is attached to the
/// picture.
pub fn strip(bytes: &[u8], keep: &StripKeep) -> Result<Vec<u8>, CodecError> {
    let format = sniff(bytes).ok_or_else(unknown_format)?;
    let picture = cut_attachments(format, bytes);
    let metadata = read(&picture)?;
    write(&picture, &stripped(&metadata, keep)).map(|written| written.bytes)
}

fn check_fields(fields: &MetadataFields) -> Result<(), CodecError> {
    if [&fields.artist, &fields.copyright]
        .into_iter()
        .any(|text| text.chars().count() > MAX_FIELD_LENGTH)
    {
        return Err(CodecError::TooLarge(format!(
            "artist and copyright hold at most {MAX_FIELD_LENGTH} characters"
        )));
    }
    Ok(())
}

/// The metadata with the artist and copyright of `fields` set in its EXIF block, which is created
/// when there is none. Fields are trimmed; empty fields are left as they are.
pub fn with_fields(metadata: &Metadata, fields: &MetadataFields) -> Result<Metadata, CodecError> {
    check_fields(fields)?;
    let artist = Some(fields.artist.trim()).filter(|text| !text.is_empty());
    let copyright = Some(fields.copyright.trim()).filter(|text| !text.is_empty());
    let mut result = metadata.normalized();
    if artist.is_some() || copyright.is_some() {
        result.exif = Some(exif::set_exif_text(
            result.exif.as_deref(),
            artist,
            copyright,
        ));
    }
    Ok(result)
}

/// Sets the artist and copyright in place by the rules of the Set copyright / author node. The
/// file is returned unchanged when both fields are empty.
pub fn set(bytes: &[u8], fields: &MetadataFields) -> Result<Vec<u8>, CodecError> {
    check_fields(fields)?;
    if fields.artist.trim().is_empty() && fields.copyright.trim().is_empty() {
        return Ok(bytes.to_vec());
    }
    let metadata = with_fields(&read(bytes)?, fields)?;
    write(bytes, &metadata).map(|written| written.bytes)
}
