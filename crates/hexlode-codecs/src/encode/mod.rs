//! Encodes RGBA pixels with each format's encoder, then writes the metadata into the file.

#[cfg(feature = "webp-lossy")]
mod webp_ffi;

use crate::error::CodecError;
use crate::guard::{Operation, guarded};
use crate::metadata;
use crate::types::{EncodeOptions, Format, Image, Metadata};

/// The web app's defaults and ranges for each encoder setting. Builds without some encoders leave
/// their settings unused.
#[cfg_attr(
    not(all(feature = "avif", feature = "webp-lossy", feature = "oxipng")),
    allow(dead_code)
)]
pub(crate) mod defaults {
    pub const JPEG_QUALITY: u8 = 90;
    pub const JPEG_PROGRESSIVE: bool = true;
    pub const WEBP_QUALITY: u8 = 90;
    pub const WEBP_EFFORT: u8 = 4;
    pub const WEBP_MAX_EFFORT: u8 = 6;
    pub const WEBP_NEAR_LOSSLESS_OFF: u8 = 100;
    pub const AVIF_QUALITY: u8 = 70;
    pub const AVIF_EFFORT: u8 = 4;
    pub const AVIF_MAX_EFFORT: u8 = 10;
    pub const JXL_QUALITY: u8 = 90;
    pub const JXL_PROGRESSIVE: bool = false;
    pub const JXL_EFFORT: u8 = 7;
    pub const JXL_MAX_EFFORT: u8 = 9;
    pub const PNG_LEVEL: u8 = 2;
    pub const PNG_MAX_LEVEL: u8 = 6;
}

pub(crate) const fn can_encode(format: Format) -> bool {
    match format {
        Format::Jpeg | Format::Png | Format::Webp | Format::Jxl | Format::Qoi => true,
        Format::Avif => cfg!(feature = "avif"),
        Format::Gif | Format::Heic | Format::Bmp | Format::Tiff => false,
    }
}

fn quality(options: &EncodeOptions, default: u8) -> u8 {
    options.quality.unwrap_or(default).clamp(1, 100)
}

fn effort(options: &EncodeOptions, default: u8, min: u8, max: u8) -> u8 {
    options.effort.unwrap_or(default).clamp(min, max)
}

pub fn encode(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    let format = options.format;
    if !can_encode(format) {
        return Err(CodecError::Unsupported {
            format,
            operation: "encoding",
        });
    }
    if image.width == 0 || image.height == 0 {
        return Err(CodecError::Corrupt("the image has no pixels".into()));
    }
    if Image::expected_len(image.width, image.height) != Some(image.pixels.len()) {
        return Err(CodecError::Corrupt(
            "the pixel buffer does not match the image size".into(),
        ));
    }
    let metadata = options
        .metadata
        .as_ref()
        .map(Metadata::normalized)
        .filter(|metadata| !metadata.is_empty());
    let encoded = guarded(format, Operation::Encode, || match format {
        Format::Jpeg => jpeg(image, options),
        Format::Png => png(image, options),
        Format::Webp => webp(image, options),
        Format::Avif => avif(image, options, metadata.as_ref()),
        Format::Jxl => jxl(image, options),
        Format::Qoi => qoi(image),
        Format::Gif | Format::Heic | Format::Bmp | Format::Tiff => Err(CodecError::Unsupported {
            format,
            operation: "encoding",
        }),
    })?;
    match (format, metadata) {
        (Format::Jpeg | Format::Png | Format::Webp | Format::Jxl, Some(metadata)) => {
            Ok(metadata::write_as(format, &encoded, &metadata)?.bytes)
        }
        _ => Ok(encoded),
    }
}

/// JPEG with optimised Huffman tables: progressive and 4:2:0 chroma unless the options say
/// otherwise, like the web app. Alpha is ignored.
fn jpeg(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
    let (Ok(width), Ok(height)) = (u16::try_from(image.width), u16::try_from(image.height)) else {
        return Err(CodecError::TooLarge(
            "JPEG allows at most 65,535 pixels per side".into(),
        ));
    };
    let mut output = Vec::new();
    let mut encoder = Encoder::new(&mut output, quality(options, defaults::JPEG_QUALITY));
    encoder.set_progressive(options.progressive.unwrap_or(defaults::JPEG_PROGRESSIVE));
    encoder.set_sampling_factor(if options.full_chroma {
        SamplingFactor::R_4_4_4
    } else {
        SamplingFactor::R_4_2_0
    });
    encoder.set_optimized_huffman_tables(true);
    encoder
        .encode(&image.pixels, width, height, ColorType::Rgba)
        .map_err(|error| CodecError::encoder(Format::Jpeg, error))?;
    Ok(output)
}

/// PNG optimised by oxipng at the level in `effort` (0 to 6, default 2), interlaced when asked.
#[cfg(feature = "oxipng")]
fn png(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    let level = effort(options, defaults::PNG_LEVEL, 0, defaults::PNG_MAX_LEVEL);
    let raw = oxipng::RawImage::new(
        image.width,
        image.height,
        oxipng::ColorType::RGBA,
        oxipng::BitDepth::Eight,
        image.pixels.clone(),
    )
    .map_err(|error| CodecError::encoder(Format::Png, error))?;
    let mut preset = oxipng::Options::from_preset(level);
    preset.interlace = Some(options.interlace);
    raw.create_optimized_png(&preset)
        .map_err(|error| CodecError::encoder(Format::Png, error))
}

/// PNG written by the `png` crate, when oxipng is not built in. It cannot interlace.
#[cfg(not(feature = "oxipng"))]
fn png(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    if options.interlace {
        return Err(CodecError::Unsupported {
            format: Format::Png,
            operation: "interlacing",
        });
    }
    let error = |error: png::EncodingError| CodecError::encoder(Format::Png, error);
    let mut output = Vec::new();
    let mut encoder = png::Encoder::new(&mut output, image.width, image.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::High);
    let mut writer = encoder.write_header().map_err(error)?;
    writer.write_image_data(&image.pixels).map_err(error)?;
    writer.finish().map_err(error)?;
    Ok(output)
}

/// WebP with libwebp: `effort` is libwebp's method, 0 to 6, default 4.
#[cfg(feature = "webp-lossy")]
fn webp(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    let (width, height) = (image.width, image.height);
    if width > webp_ffi::MAX_SIDE || height > webp_ffi::MAX_SIDE {
        return Err(CodecError::TooLarge(
            "WebP allows at most 16,383 pixels per side".into(),
        ));
    }
    let settings = webp_ffi::Settings {
        lossless: options.lossless,
        quality: f32::from(quality(options, defaults::WEBP_QUALITY)),
        method: effort(options, defaults::WEBP_EFFORT, 0, defaults::WEBP_MAX_EFFORT),
        near_lossless: options
            .near_lossless
            .unwrap_or(defaults::WEBP_NEAR_LOSSLESS_OFF)
            .min(defaults::WEBP_NEAR_LOSSLESS_OFF),
        sharp_yuv: options.sharp_yuv,
    };
    webp_ffi::encode_rgba(&image.pixels, width, height, settings)
        .map_err(|error| CodecError::encoder(Format::Webp, error))
}

/// Lossless WebP with the pure-Rust encoder, when libwebp is not built in. It has no
/// near-lossless mode, so it keeps every pixel exactly.
#[cfg(not(feature = "webp-lossy"))]
fn webp(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    if !options.lossless {
        return Err(CodecError::Unsupported {
            format: Format::Webp,
            operation: "lossy encoding",
        });
    }
    let mut output = Vec::new();
    image_webp::WebPEncoder::new(&mut output)
        .encode(
            &image.pixels,
            image.width,
            image.height,
            image_webp::ColorType::Rgba8,
        )
        .map_err(|error| CodecError::encoder(Format::Webp, error))?;
    Ok(output)
}

/// AVIF with rav1e: `effort` 0 to 10 (default 4) maps to speed `10 - effort`. The EXIF block
/// goes into the file with an upright orientation: AVIF orientation lives in `irot` and `imir`,
/// which the encoder does not write, so the pixels must already be upright.
#[cfg(feature = "avif")]
fn avif(
    image: &Image,
    options: &EncodeOptions,
    metadata: Option<&Metadata>,
) -> Result<Vec<u8>, CodecError> {
    use ravif::{Encoder, Img, RGBA8};
    if options.lossless {
        return Err(CodecError::Unsupported {
            format: Format::Avif,
            operation: "lossless encoding",
        });
    }
    let quality = f32::from(quality(options, defaults::AVIF_QUALITY));
    let speed = (defaults::AVIF_MAX_EFFORT
        - effort(options, defaults::AVIF_EFFORT, 0, defaults::AVIF_MAX_EFFORT))
    .max(1);
    let pixels: Vec<RGBA8> = image
        .pixels
        .as_chunks::<4>()
        .0
        .iter()
        .map(|pixel| RGBA8 {
            r: pixel[0],
            g: pixel[1],
            b: pixel[2],
            a: pixel[3],
        })
        .collect();
    let mut encoder = Encoder::new()
        .with_quality(quality)
        .with_alpha_quality(quality)
        .with_speed(speed);
    if let Some(block) = metadata.and_then(|metadata| metadata.exif.as_deref()) {
        let upright = metadata::exif::with_upright_orientation(block);
        let item = [[0u8; 4].as_slice(), upright.as_slice()].concat();
        encoder = encoder.with_exif(item);
    }
    let width = crate::bytes::usize_of(image.width);
    let height = crate::bytes::usize_of(image.height);
    let encoded = encoder
        .encode_rgba(Img::new(pixels.as_slice(), width, height))
        .map_err(|error| CodecError::encoder(Format::Avif, error))?;
    Ok(encoded.avif_file)
}

#[cfg(not(feature = "avif"))]
fn avif(
    _image: &Image,
    _options: &EncodeOptions,
    _metadata: Option<&Metadata>,
) -> Result<Vec<u8>, CodecError> {
    Err(CodecError::Unsupported {
        format: Format::Avif,
        operation: "encoding",
    })
}

/// JPEG XL with jixel: `effort` 1 to 9 (default 7) picks the encoder speed. Opaque images are
/// written without an alpha channel.
fn jxl(image: &Image, options: &EncodeOptions) -> Result<Vec<u8>, CodecError> {
    use jixel::{EncodeConfig, Speed};
    let mut config = EncodeConfig::default()
        .with_quality(f32::from(quality(options, defaults::JXL_QUALITY)))
        .with_lossless(options.lossless);
    config.progressive = options.progressive.unwrap_or(defaults::JXL_PROGRESSIVE);
    config.speed = match effort(options, defaults::JXL_EFFORT, 1, defaults::JXL_MAX_EFFORT) {
        1 => Speed::UltraFast,
        2 => Speed::Fastest,
        3..=5 => Speed::Fast,
        6 | 7 => Speed::Medium,
        8 => Speed::MediumSlow,
        _ => Speed::Slow,
    };
    // Alpha written with the portable syntax, which every decoder, jxl-oxide included, reads.
    config.function_fields_portable = true;
    let width = crate::bytes::usize_of(image.width);
    let height = crate::bytes::usize_of(image.height);
    let encoded = if image.has_alpha() {
        jixel::encode_image_with_alpha(&image.pixels, width, height, &config)
    } else {
        let rgb: Vec<u8> = image
            .pixels
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
            .collect();
        jixel::encode_image(&rgb, width, height, &config)
    };
    encoded.map_err(|error| CodecError::encoder(Format::Jxl, error))
}

fn qoi(image: &Image) -> Result<Vec<u8>, CodecError> {
    qoi::encode_to_vec(&image.pixels, image.width, image.height)
        .map_err(|error| CodecError::encoder(Format::Qoi, error))
}
