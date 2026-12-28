//! Native image codecs for Hexlode: format detection, header reading, decoding to RGBA, encoding,
//! orientation and in-place metadata editing.
//!
//! Every function takes untrusted bytes. Sizes are checked against [`Limits`] before anything
//! large is allocated, malformed input returns [`CodecError::Corrupt`], and a panic inside a
//! third-party decoder or encoder is caught and returned as an error.
//!
//! The behaviour follows the web app: EXIF orientation is reported, not applied, except where the
//! format's decoder turns the pixels itself (HEIC, JPEG XL, TIFF); metadata is rewritten without
//! re-encoding; and encoder settings use the web app's defaults.

mod bytes;
mod decode;
mod encode;
mod error;
mod guard;
mod header;
#[cfg(feature = "heic")]
mod heic;
mod isobmff;
pub mod metadata;
pub mod orient;
mod sniff;
mod types;

pub use encode::encode;
pub use error::CodecError;
pub use header::read_header;
pub use metadata::{MetadataFields, MetadataPart, StripKeep, StripMode, Written};
pub use sniff::sniff;
pub use types::{Decoded, EncodeOptions, Format, Header, Image, Limits, Metadata};

use guard::{Operation, guarded};

/// Whether this build can decode `format`.
pub fn can_decode(format: Format) -> bool {
    match format {
        Format::Jpeg
        | Format::Png
        | Format::Webp
        | Format::Jxl
        | Format::Qoi
        | Format::Gif
        | Format::Bmp
        | Format::Tiff => true,
        Format::Avif => cfg!(feature = "avif"),
        Format::Heic => cfg!(feature = "heic"),
    }
}

/// Whether this build can encode `format`. GIF, HEIC, BMP and TIFF are input formats only.
pub fn can_encode(format: Format) -> bool {
    encode::can_encode(format)
}

/// Refuses an image larger than the limits allow.
pub(crate) fn check_size(width: u32, height: u32, limits: &Limits) -> Result<(), CodecError> {
    if width > limits.max_dimension || height > limits.max_dimension {
        return Err(CodecError::TooLarge(format!(
            "the image is {width}×{height} pixels; each side may be at most {}",
            limits.max_dimension
        )));
    }
    if u64::from(width) * u64::from(height) > limits.max_pixels {
        return Err(CodecError::TooLarge(format!(
            "the image is {width}×{height} pixels; it may have at most {} pixels",
            limits.max_pixels
        )));
    }
    Ok(())
}

fn check_bytes(bytes: &[u8], limits: &Limits) -> Result<(), CodecError> {
    if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > limits.max_bytes {
        return Err(CodecError::TooLarge(format!(
            "the file is larger than {} bytes",
            limits.max_bytes
        )));
    }
    Ok(())
}

/// Decodes the first image of a file to RGBA pixels, with its metadata.
///
/// The header is read and checked against `limits` before the pixels are decoded. GIF files give
/// their first frame and animated WebP files their first frame, each on the full canvas.
pub fn decode(bytes: &[u8], limits: &Limits) -> Result<Decoded, CodecError> {
    check_bytes(bytes, limits)?;
    let header::Inspected { header, metadata } = header::inspect(bytes)?;
    check_size(header.width, header.height, limits)?;
    let format = header.format;
    if !can_decode(format) {
        return Err(CodecError::Unsupported {
            format,
            operation: "decoding",
        });
    }
    let image = guarded(format, Operation::Decode, || {
        decode::pixels(bytes, &header, limits)
    })?;
    check_size(image.width, image.height, limits)?;
    if Image::expected_len(image.width, image.height) != Some(image.pixels.len()) {
        return Err(CodecError::corrupt(
            format,
            "the decoder returned too few pixels",
        ));
    }
    Ok(Decoded {
        image,
        format,
        metadata,
        orientation: header.orientation,
    })
}

/// Makes a PNG file smaller without changing its pixels or metadata, with oxipng at `level`
/// (0 to 6; higher is slower and smaller). `interlace` turns Adam7 interlacing on or off. Files
/// whose chunks forbid changes, such as signed C2PA manifests, are returned unchanged, as is a file
/// that the change would not make smaller.
#[cfg(feature = "oxipng")]
pub fn optimize_png(bytes: &[u8], level: u8, interlace: bool) -> Result<Vec<u8>, CodecError> {
    use oxipng::PngError;
    let limits = Limits::default();
    check_bytes(bytes, &limits)?;
    let header = read_header(bytes)?;
    if header.format != Format::Png {
        return Err(CodecError::Corrupt("the file is not a PNG image".into()));
    }
    check_size(header.width, header.height, &limits)?;
    let mut options = oxipng::Options::from_preset(level.min(6));
    options.interlace = Some(interlace);
    options.max_decompressed_size =
        Some(crate::bytes::to_usize(limits.max_pixels.saturating_mul(8)));
    guarded(
        Format::Png,
        Operation::Encode,
        || match oxipng::optimize_from_memory(bytes, &options) {
            Ok(optimized) => Ok(optimized),
            Err(PngError::C2PAMetadataPreventsChanges | PngError::ChunkPreventsChanges(_)) => {
                Ok(bytes.to_vec())
            }
            Err(error) => Err(CodecError::corrupt(Format::Png, error)),
        },
    )
}

/// PNG optimisation needs the `oxipng` feature.
#[cfg(not(feature = "oxipng"))]
pub fn optimize_png(_bytes: &[u8], _level: u8, _interlace: bool) -> Result<Vec<u8>, CodecError> {
    Err(CodecError::Unsupported {
        format: Format::Png,
        operation: "optimising",
    })
}
