//! The public data types: formats, limits, headers, pixels and encoder settings.

use std::fmt;

use serde::{Deserialize, Serialize};

/// An image file format. The serialised names match the format ids of the web app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Jpeg,
    Png,
    Webp,
    Avif,
    Jxl,
    Qoi,
    Gif,
    Heic,
    Bmp,
    Tiff,
}

impl Format {
    /// Every format, in a stable order.
    pub const ALL: [Self; 10] = [
        Self::Jpeg,
        Self::Png,
        Self::Webp,
        Self::Avif,
        Self::Jxl,
        Self::Qoi,
        Self::Gif,
        Self::Heic,
        Self::Bmp,
        Self::Tiff,
    ];

    /// The id used in pipeline files and settings, such as `jpeg` or `jxl`.
    pub const fn id(self) -> &'static str {
        match self {
            Self::Jpeg => "jpeg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Jxl => "jxl",
            Self::Qoi => "qoi",
            Self::Gif => "gif",
            Self::Heic => "heic",
            Self::Bmp => "bmp",
            Self::Tiff => "tiff",
        }
    }

    /// The usual file extension, without the dot.
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Jpeg => "jpg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Jxl => "jxl",
            Self::Qoi => "qoi",
            Self::Gif => "gif",
            Self::Heic => "heic",
            Self::Bmp => "bmp",
            Self::Tiff => "tif",
        }
    }

    /// The media type, such as `image/jpeg`.
    pub const fn mime_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Webp => "image/webp",
            Self::Avif => "image/avif",
            Self::Jxl => "image/jxl",
            Self::Qoi => "image/qoi",
            Self::Gif => "image/gif",
            Self::Heic => "image/heic",
            Self::Bmp => "image/bmp",
            Self::Tiff => "image/tiff",
        }
    }

    /// The format for an id from [`Format::id`].
    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|format| format.id() == id)
    }
}

impl fmt::Display for Format {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Jpeg => "JPEG",
            Self::Png => "PNG",
            Self::Webp => "WebP",
            Self::Avif => "AVIF",
            Self::Jxl => "JPEG XL",
            Self::Qoi => "QOI",
            Self::Gif => "GIF",
            Self::Heic => "HEIC",
            Self::Bmp => "BMP",
            Self::Tiff => "TIFF",
        })
    }
}

/// The largest input [`decode`](crate::decode) accepts, in file bytes, pixels and pixels per side.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(clippy::struct_field_names)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_pixels: u64,
    pub max_dimension: u32,
}

impl Limits {
    /// 256 MiB, the input limit of the web app.
    pub const DEFAULT_MAX_BYTES: u64 = 256 * 1024 * 1024;
    /// 400 MiB of RGBA pixels, the decode limit of the web app.
    pub const DEFAULT_MAX_PIXELS: u64 = 400 * 1024 * 1024 / 4;
    /// The largest side the web app and the WebP format accept.
    pub const DEFAULT_MAX_DIMENSION: u32 = 16_383;
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_bytes: Self::DEFAULT_MAX_BYTES,
            max_pixels: Self::DEFAULT_MAX_PIXELS,
            max_dimension: Self::DEFAULT_MAX_DIMENSION,
        }
    }
}

/// What a file says about its image before any pixels are decoded.
///
/// `width` and `height` are the size [`decode`](crate::decode) returns. `orientation` is the EXIF
/// orientation (1 to 8) still to be applied with [`orient::apply`](crate::orient::apply); it is 1
/// when the decoder turns the pixels itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Header {
    pub format: Format,
    pub width: u32,
    pub height: u32,
    pub has_alpha: bool,
    pub orientation: u16,
}

/// The metadata a file carries. Empty blocks are stored as `None`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Metadata {
    /// A TIFF-structured EXIF block, starting with the byte-order mark.
    pub exif: Option<Vec<u8>>,
    /// An XMP packet.
    pub xmp: Option<Vec<u8>>,
    /// An ICC colour profile.
    pub icc: Option<Vec<u8>>,
}

impl Metadata {
    pub fn is_empty(&self) -> bool {
        self.exif.is_none() && self.xmp.is_none() && self.icc.is_none()
    }

    /// The parts that are present, in the order EXIF, XMP, ICC.
    pub fn parts(&self) -> Vec<crate::metadata::MetadataPart> {
        use crate::metadata::MetadataPart;
        let mut parts = Vec::new();
        if self.exif.is_some() {
            parts.push(MetadataPart::Exif);
        }
        if self.xmp.is_some() {
            parts.push(MetadataPart::Xmp);
        }
        if self.icc.is_some() {
            parts.push(MetadataPart::Icc);
        }
        parts
    }

    /// A copy with empty blocks turned into `None`.
    pub(crate) fn normalized(&self) -> Self {
        let keep = |block: &Option<Vec<u8>>| block.clone().filter(|bytes| !bytes.is_empty());
        Self {
            exif: keep(&self.exif),
            xmp: keep(&self.xmp),
            icc: keep(&self.icc),
        }
    }
}

/// RGBA pixels with 8 bits per channel and straight alpha, stored row by row from the top left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

impl Image {
    /// The number of bytes `pixels` must hold for this size, or `None` when it overflows.
    pub fn expected_len(width: u32, height: u32) -> Option<usize> {
        usize::try_from(width)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?
            .checked_mul(4)
    }

    /// Whether any pixel is not fully opaque.
    pub fn has_alpha(&self) -> bool {
        self.pixels
            .as_chunks::<4>()
            .0
            .iter()
            .any(|pixel| pixel[3] != 255)
    }
}

/// A decoded image with its source format and metadata.
///
/// `orientation` is the EXIF orientation still to be applied, as in [`Header`].
#[derive(Debug, Clone)]
pub struct Decoded {
    pub image: Image,
    pub format: Format,
    pub metadata: Metadata,
    pub orientation: u16,
}

/// Encoder settings, matching the Convert node of the web app.
///
/// `quality` runs from 1 to 100 and `effort` from 0 to 10; each format clamps them to its own
/// range and uses the web app's default when they are `None`. A setting a format does not have is
/// ignored. `metadata` is written into the file where the format can hold it.
///
/// AVIF has no chroma setting here: its encoder always writes 4:4:4, which keeps all the colour
/// detail.
#[derive(Debug, Clone)]
pub struct EncodeOptions {
    pub format: Format,
    pub quality: Option<u8>,
    pub lossless: bool,
    pub effort: Option<u8>,
    /// JPEG and JPEG XL: write the image in passes, coarse first. `None` is the format's default,
    /// on for JPEG and off for JPEG XL.
    pub progressive: Option<bool>,
    /// JPEG: keep colour at full resolution (4:4:4) instead of halving it each way (4:2:0).
    pub full_chroma: bool,
    /// Lossless WebP: preprocessing that changes pixels slightly to make the file smaller, from 0
    /// (most change) to 100 (off, the default). Lossy WebP ignores it, as libwebp does.
    pub near_lossless: Option<u8>,
    /// Lossy WebP: a slower, sharper conversion from RGB to YUV.
    pub sharp_yuv: bool,
    /// PNG: Adam7 interlacing. Needs the `oxipng` feature.
    pub interlace: bool,
    pub metadata: Option<Metadata>,
}

impl EncodeOptions {
    /// The format's default settings, without metadata.
    pub const fn new(format: Format) -> Self {
        Self {
            format,
            quality: None,
            lossless: false,
            effort: None,
            progressive: None,
            full_chroma: false,
            near_lossless: None,
            sharp_yuv: false,
            interlace: false,
            metadata: None,
        }
    }
}
