//! Reads the size, alpha and orientation of an image from its header, without decoding pixels.

use std::io::Cursor;

use crate::bytes::{be16, be32, has_at, le16, le24, le32, u8_at};
use crate::error::CodecError;
use crate::guard::{Operation, guarded};
use crate::isobmff::{self, BoxRange, child_boxes, item_properties, meta_children};
use crate::metadata::{self, exif};
use crate::sniff::sniff;
use crate::types::{Format, Header, Metadata};

/// The allocation limit for parsing a JPEG XL header and its embedded colour profile.
const JXL_HEADER_MEMORY: usize = 64 * 1024 * 1024;

/// The largest side the BMP header reader accepts, so that [`crate::decode`] can report a larger
/// image as too large rather than damaged.
const HEADER_MAX_SIDE: usize = 1 << 30;

/// The JPEG markers that start a frame header and hold the image size.
const START_OF_FRAME: [u8; 13] = [
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
];

/// The auxiliary image types that mark an alpha plane in AVIF and HEIC files.
const ALPHA_AUXILIARY_TYPES: [&[u8]; 2] = [
    b"urn:mpeg:mpegB:cicp:systems:auxiliary:alpha",
    b"urn:mpeg:hevc:2015:auxid:1",
];

/// A header with the metadata read on the way, which decoding reuses.
pub(crate) struct Inspected {
    pub header: Header,
    pub metadata: Metadata,
}

struct Size {
    width: u32,
    height: u32,
    has_alpha: bool,
}

fn malformed(format: Format) -> CodecError {
    CodecError::corrupt(format, "the header is malformed")
}

fn truncated(format: Format) -> CodecError {
    CodecError::corrupt(format, "the header is cut short")
}

pub fn read_header(bytes: &[u8]) -> Result<Header, CodecError> {
    inspect(bytes).map(|inspected| inspected.header)
}

pub(crate) fn inspect(bytes: &[u8]) -> Result<Inspected, CodecError> {
    let format = sniff(bytes).ok_or_else(|| {
        CodecError::Corrupt("the file is not an image in a supported format".into())
    })?;
    let mut metadata = metadata::read_as(format, bytes)?;
    let exif_orientation = exif::orientation(metadata.exif.as_deref());
    let (size, orientation) = match format {
        Format::Jpeg => (jpeg(bytes)?, exif_orientation),
        Format::Png => (png(bytes)?, exif_orientation),
        Format::Webp => (webp(bytes)?, exif_orientation),
        Format::Avif => (avif(bytes)?, exif_orientation),
        Format::Jxl => {
            let (size, codestream_orientation) = jxl(bytes)?;
            // The decoder turns the pixels by the codestream's orientation, which the EXIF block
            // repeats; report them upright so they are not turned twice.
            if codestream_orientation == 1 {
                (size, exif_orientation)
            } else {
                metadata.exif = metadata
                    .exif
                    .map(|block| exif::with_upright_orientation(&block));
                (size, 1)
            }
        }
        Format::Qoi => (qoi(bytes)?, 1),
        Format::Gif => (gif(bytes)?, 1),
        Format::Heic => (heic(bytes)?, 1),
        Format::Bmp => (bmp(bytes)?, 1),
        Format::Tiff => (tiff(bytes)?, 1),
    };
    if size.width == 0 || size.height == 0 {
        return Err(CodecError::corrupt(format, "the image has no pixels"));
    }
    Ok(Inspected {
        header: Header {
            format,
            width: size.width,
            height: size.height,
            has_alpha: size.has_alpha,
            orientation,
        },
        metadata,
    })
}

fn png(bytes: &[u8]) -> Result<Size, CodecError> {
    if bytes.len() < 33 {
        return Err(truncated(Format::Png));
    }
    if !has_at(bytes, 12, b"IHDR") || be32(bytes, 8) != Some(13) {
        return Err(malformed(Format::Png));
    }
    let (Some(width), Some(height), Some(colour_type)) =
        (be32(bytes, 16), be32(bytes, 20), u8_at(bytes, 25))
    else {
        return Err(truncated(Format::Png));
    };
    Ok(Size {
        width,
        height,
        has_alpha: matches!(colour_type, 4 | 6) || png_has_transparency(bytes),
    })
}

/// Whether a `tRNS` chunk comes before the image data.
fn png_has_transparency(bytes: &[u8]) -> bool {
    let mut offset: usize = 8;
    while let (Some(length), Some(kind)) = (be32(bytes, offset), bytes.get(offset + 4..offset + 8))
    {
        match kind {
            b"tRNS" => return true,
            b"IDAT" | b"IEND" => return false,
            _ => {}
        }
        offset = offset
            .saturating_add(12)
            .saturating_add(crate::bytes::usize_of(length));
    }
    false
}

fn jpeg(bytes: &[u8]) -> Result<Size, CodecError> {
    let mut offset = 2;
    while offset < bytes.len() {
        while u8_at(bytes, offset) == Some(0xff) {
            offset += 1;
        }
        let Some(marker) = u8_at(bytes, offset) else {
            break;
        };
        offset += 1;
        // The scan or the end came before any frame header.
        if marker == 0xd9 || marker == 0xda {
            return Err(malformed(Format::Jpeg));
        }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            continue;
        }
        let Some(length) = be16(bytes, offset).map(usize::from) else {
            break;
        };
        if length < 2 {
            return Err(malformed(Format::Jpeg));
        }
        if offset + length > bytes.len() {
            break;
        }
        if START_OF_FRAME.contains(&marker) {
            if length < 7 {
                return Err(malformed(Format::Jpeg));
            }
            let (Some(height), Some(width)) = (be16(bytes, offset + 3), be16(bytes, offset + 5))
            else {
                return Err(truncated(Format::Jpeg));
            };
            return Ok(Size {
                width: u32::from(width),
                height: u32::from(height),
                has_alpha: false,
            });
        }
        offset += length;
    }
    Err(truncated(Format::Jpeg))
}

fn webp(bytes: &[u8]) -> Result<Size, CodecError> {
    if bytes.len() < 30 {
        return Err(truncated(Format::Webp));
    }
    let size = |width: Option<u32>, height: Option<u32>, has_alpha: bool| match (width, height) {
        (Some(width), Some(height)) => Ok(Size {
            width,
            height,
            has_alpha,
        }),
        _ => Err(truncated(Format::Webp)),
    };
    match bytes.get(12..16) {
        Some(b"VP8X") => size(
            le24(bytes, 24).map(|width| width + 1),
            le24(bytes, 27).map(|height| height + 1),
            u8_at(bytes, 20).is_some_and(|flags| flags & 0x10 != 0),
        ),
        Some(b"VP8L") => {
            if u8_at(bytes, 20) != Some(0x2f) {
                return Err(malformed(Format::Webp));
            }
            let bits = le32(bytes, 21).ok_or_else(|| truncated(Format::Webp))?;
            size(
                Some((bits & 0x3fff) + 1),
                Some(((bits >> 14) & 0x3fff) + 1),
                (bits >> 28) & 1 == 1,
            )
        }
        Some(b"VP8 ") => {
            if !has_at(bytes, 23, &[0x9d, 0x01, 0x2a]) {
                return Err(malformed(Format::Webp));
            }
            size(
                le16(bytes, 26).map(|width| u32::from(width & 0x3fff)),
                le16(bytes, 28).map(|height| u32::from(height & 0x3fff)),
                false,
            )
        }
        _ => Err(malformed(Format::Webp)),
    }
}

/// Whether the file has an auxiliary image that is an alpha plane.
fn has_alpha_plane(bytes: &[u8]) -> bool {
    let Some(children) = meta_children(bytes) else {
        return false;
    };
    let Some(iprp) = isobmff::find(&children, *b"iprp") else {
        return false;
    };
    let Some(ipco) = isobmff::find(&child_boxes(bytes, iprp.start, iprp.end), *b"ipco").copied()
    else {
        return false;
    };
    child_boxes(bytes, ipco.start, ipco.end)
        .iter()
        .any(|property| is_alpha_auxiliary(bytes, property))
}

/// Whether `property` is an `auxC` property that marks its item as an alpha plane.
pub(crate) fn is_alpha_auxiliary(bytes: &[u8], property: &BoxRange) -> bool {
    if !property.is(*b"auxC") {
        return false;
    }
    let payload = property.payload(bytes);
    let urn = payload.get(4..).unwrap_or_default();
    let end = urn.iter().position(|&byte| byte == 0).unwrap_or(urn.len());
    ALPHA_AUXILIARY_TYPES.contains(&&urn[..end])
}

/// AVIF sizes come from the first `ispe` property, which can follow the image data.
fn avif(bytes: &[u8]) -> Result<Size, CodecError> {
    let ftyp_size = be32(bytes, 0).map_or(0, crate::bytes::usize_of);
    let at = bytes
        .get(ftyp_size..)
        .and_then(|rest| rest.windows(4).position(|window| window == b"ispe"))
        .map(|index| ftyp_size + index)
        .filter(|&at| at + 20 <= bytes.len())
        .ok_or_else(|| truncated(Format::Avif))?;
    let (Some(width), Some(height)) = (be32(bytes, at + 8), be32(bytes, at + 12)) else {
        return Err(truncated(Format::Avif));
    };
    Ok(Size {
        width,
        height,
        has_alpha: has_alpha_plane(bytes),
    })
}

/// HEIC sizes come from the primary item's properties, in their listed order: `ispe` gives the
/// coded size, a clean aperture (`clap`) crops it, and a quarter turn (`irot`) swaps it. The
/// decoder applies all three, so this is the size it decodes at. For a grid, `ispe` is the size of
/// the joined tiles, which the decoder checks against the grid's own description.
fn heic(bytes: &[u8]) -> Result<Size, CodecError> {
    let children = meta_children(bytes).ok_or_else(|| truncated(Format::Heic))?;
    let primary =
        isobmff::primary_item_id(bytes, &children).ok_or_else(|| malformed(Format::Heic))?;
    let mut size: Option<(u32, u32)> = None;
    for property in item_properties(bytes, &children, primary) {
        size = apply_property(bytes, &property, size);
    }
    let (width, height) = size.ok_or_else(|| malformed(Format::Heic))?;
    Ok(Size {
        width,
        height,
        has_alpha: has_alpha_plane(bytes),
    })
}

fn apply_property(
    bytes: &[u8],
    property: &BoxRange,
    size: Option<(u32, u32)>,
) -> Option<(u32, u32)> {
    let length = property.end.saturating_sub(property.start);
    if property.is(*b"ispe") && length >= 12 {
        return Some((
            be32(bytes, property.start + 4)?,
            be32(bytes, property.start + 8)?,
        ));
    }
    let current = size?;
    if property.is(*b"clap") && length >= 16 {
        let fraction = |at: usize| -> Option<u32> {
            let numerator = be32(bytes, property.start + at)?;
            let denominator = be32(bytes, property.start + at + 4)?;
            Some(isobmff::rounded_ratio(numerator, denominator))
        };
        return Some((fraction(0)?, fraction(8)?));
    }
    if property.is(*b"irot") && u8_at(bytes, property.start).is_some_and(|turns| turns % 2 == 1) {
        return Some((current.1, current.0));
    }
    Some(current)
}

/// The JPEG XL size with its orientation applied, the alpha flag and the codestream orientation.
fn jxl(bytes: &[u8]) -> Result<(Size, u32), CodecError> {
    use jxl_oxide::{AllocTracker, InitializeResult, JxlImage, JxlThreadPool};
    guarded(Format::Jxl, Operation::Decode, || {
        let corrupt = |error: Box<dyn std::error::Error + Send + Sync>| {
            CodecError::corrupt(Format::Jxl, error)
        };
        let mut uninit = JxlImage::builder()
            .pool(JxlThreadPool::none())
            .alloc_tracker(AllocTracker::with_limit(JXL_HEADER_MEMORY))
            .build_uninit();
        uninit.feed_bytes(bytes).map_err(corrupt)?;
        match uninit.try_init().map_err(corrupt)? {
            InitializeResult::NeedMoreData(_) => Err(truncated(Format::Jxl)),
            InitializeResult::Initialized(image) => Ok((
                Size {
                    width: image.width(),
                    height: image.height(),
                    has_alpha: image.pixel_format().has_alpha(),
                },
                image.image_header().metadata.orientation,
            )),
        }
    })
}

fn qoi(bytes: &[u8]) -> Result<Size, CodecError> {
    let (Some(width), Some(height), Some(channels)) =
        (be32(bytes, 4), be32(bytes, 8), u8_at(bytes, 12))
    else {
        return Err(truncated(Format::Qoi));
    };
    Ok(Size {
        width,
        height,
        has_alpha: channels == 4,
    })
}

/// The logical screen size. The first frame is drawn on a transparent screen, so the image has
/// alpha when that frame has a transparent colour or does not cover the screen.
fn gif(bytes: &[u8]) -> Result<Size, CodecError> {
    let (Some(width), Some(height), Some(packed)) =
        (le16(bytes, 6), le16(bytes, 8), u8_at(bytes, 10))
    else {
        return Err(truncated(Format::Gif));
    };
    let mut at = 13;
    if packed & 0x80 != 0 {
        at += 3 << ((packed & 7) + 1);
    }
    let mut transparent = false;
    loop {
        match u8_at(bytes, at).ok_or_else(|| truncated(Format::Gif))? {
            0x21 => {
                let label = u8_at(bytes, at + 1).ok_or_else(|| truncated(Format::Gif))?;
                if label == 0xf9 {
                    transparent |= u8_at(bytes, at + 3).is_some_and(|flags| flags & 1 == 1);
                }
                at += 2;
                loop {
                    let length = u8_at(bytes, at).ok_or_else(|| truncated(Format::Gif))?;
                    at += 1 + usize::from(length);
                    if length == 0 {
                        break;
                    }
                }
            }
            0x2c => {
                let frame = (
                    le16(bytes, at + 1),
                    le16(bytes, at + 3),
                    le16(bytes, at + 5),
                    le16(bytes, at + 7),
                );
                let (Some(left), Some(top), Some(frame_width), Some(frame_height)) = frame else {
                    return Err(truncated(Format::Gif));
                };
                let covers =
                    left == 0 && top == 0 && frame_width >= width && frame_height >= height;
                return Ok(Size {
                    width: u32::from(width),
                    height: u32::from(height),
                    has_alpha: transparent || !covers,
                });
            }
            _ => return Err(malformed(Format::Gif)),
        }
    }
}

fn bmp(bytes: &[u8]) -> Result<Size, CodecError> {
    use zune_core::bytestream::ZCursor;
    use zune_core::colorspace::ColorSpace;
    use zune_core::options::DecoderOptions;
    guarded(Format::Bmp, Operation::Decode, || {
        // The caller checks the size against its limits; the header is read whatever it says.
        let options = DecoderOptions::default()
            .set_max_width(HEADER_MAX_SIDE)
            .set_max_height(HEADER_MAX_SIDE);
        let mut decoder = zune_bmp::BmpDecoder::new_with_options(ZCursor::new(bytes), options);
        decoder
            .decode_headers()
            .map_err(|error| CodecError::corrupt(Format::Bmp, format!("{error:?}")))?;
        let (width, height) = decoder.dimensions().ok_or_else(|| malformed(Format::Bmp))?;
        let has_alpha = matches!(
            decoder.colorspace(),
            Some(ColorSpace::RGBA | ColorSpace::LumaA)
        );
        Ok(Size {
            width: u32::try_from(width).map_err(|_| malformed(Format::Bmp))?,
            height: u32::try_from(height).map_err(|_| malformed(Format::Bmp))?,
            has_alpha,
        })
    })
}

fn tiff(bytes: &[u8]) -> Result<Size, CodecError> {
    use tiff::ColorType;
    use tiff::decoder::Decoder;
    use tiff::tags::Tag;
    guarded(Format::Tiff, Operation::Decode, || {
        let corrupt = |error: tiff::TiffError| CodecError::corrupt(Format::Tiff, error);
        let mut decoder = Decoder::new(Cursor::new(bytes)).map_err(corrupt)?;
        let (width, height) = decoder.dimensions().map_err(corrupt)?;
        let has_alpha = matches!(
            decoder.colortype().map_err(corrupt)?,
            ColorType::GrayA(_) | ColorType::RGBA(_) | ColorType::CMYKA(_)
        );
        let orientation = decoder
            .find_tag_unsigned::<u16>(Tag::Orientation)
            .ok()
            .flatten()
            .unwrap_or(1);
        let (width, height) = if (5..=8).contains(&orientation) {
            (height, width)
        } else {
            (width, height)
        };
        Ok(Size {
            width,
            height,
            has_alpha,
        })
    })
}

/// The orientation tag of a TIFF file's first image, 1 when it has none.
pub(crate) fn tiff_orientation(bytes: &[u8]) -> u16 {
    tiff::decoder::Decoder::new(Cursor::new(bytes))
        .ok()
        .and_then(|mut decoder| {
            decoder
                .find_tag_unsigned::<u16>(tiff::tags::Tag::Orientation)
                .ok()
        })
        .flatten()
        .filter(|orientation| (1..=8).contains(orientation))
        .unwrap_or(1)
}
