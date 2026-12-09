//! Decodes pixels with each format's decoder. [`crate::decode`] has already checked the header
//! against the limits, so each decoder gets a memory cap sized for the image it announced.

use std::io::Cursor;

use crate::bytes::usize_of;
use crate::error::CodecError;
use crate::types::{Format, Header, Image, Limits};

/// Memory a decoder may use beyond the pixels it returns, for tables, rows and profiles.
const DECODER_OVERHEAD: u64 = 64 * 1024 * 1024;

/// A memory cap of `bytes_per_pixel` for every pixel the header announced, plus the overhead.
fn budget(header: &Header, bytes_per_pixel: u64) -> u64 {
    (u64::from(header.width) * u64::from(header.height))
        .saturating_mul(bytes_per_pixel)
        .saturating_add(DECODER_OVERHEAD)
}

fn budget_usize(header: &Header, bytes_per_pixel: u64) -> usize {
    crate::bytes::to_usize(budget(header, bytes_per_pixel))
}

/// Builds RGBA pixels from samples with one to four channels: grey, grey and alpha, RGB, RGBA.
fn to_rgba(
    format: Format,
    width: u32,
    height: u32,
    samples: Vec<u8>,
    channels: usize,
) -> Result<Image, CodecError> {
    if !(1..=4).contains(&channels) {
        return Err(CodecError::Unsupported {
            format,
            operation: "decoding this channel layout",
        });
    }
    let pixels = Image::expected_len(width, height)
        .ok_or_else(|| CodecError::TooLarge(format!("{format} image is {width}×{height}")))?
        / 4;
    if samples.len() != pixels * channels {
        return Err(CodecError::corrupt(
            format,
            "the decoder returned too few pixels",
        ));
    }
    let pixels = match channels {
        3 => samples
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255])
            .collect(),
        2 => samples
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]])
            .collect(),
        1 => samples
            .iter()
            .flat_map(|&grey| [grey, grey, grey, 255])
            .collect(),
        _ => samples,
    };
    Ok(Image {
        width,
        height,
        pixels,
    })
}

/// A 16-bit sample rounded to 8 bits.
fn narrow(value: u16) -> u8 {
    ((u32::from(value) * 255 + 32_767) / 65_535) as u8
}

/// Undoes premultiplied alpha, for files that store their colours multiplied by it.
#[cfg(any(feature = "heic", test))]
fn unpremultiply(pixels: &mut [u8]) {
    for pixel in pixels.as_chunks_mut::<4>().0 {
        let alpha = u32::from(pixel[3]);
        if alpha == 0 || alpha == 255 {
            continue;
        }
        for channel in &mut pixel[..3] {
            *channel = ((u32::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
        }
    }
}

/// Decodes the pixels of a file whose header has been read and checked.
pub(crate) fn pixels(bytes: &[u8], header: &Header, limits: &Limits) -> Result<Image, CodecError> {
    match header.format {
        Format::Jpeg => jpeg(bytes, limits),
        Format::Png => png(bytes, header),
        Format::Webp => webp(bytes, header),
        Format::Avif => avif(bytes, limits),
        Format::Jxl => jxl(bytes, header),
        Format::Qoi => qoi(bytes),
        Format::Gif => gif(bytes, header),
        Format::Heic => heic(bytes, limits),
        Format::Bmp => bmp(bytes, limits),
        Format::Tiff => tiff(bytes, header),
    }
}

fn jpeg(bytes: &[u8], limits: &Limits) -> Result<Image, CodecError> {
    use zune_core::bytestream::ZCursor;
    use zune_core::colorspace::ColorSpace;
    use zune_core::options::DecoderOptions;
    let side = usize_of(limits.max_dimension);
    let options = DecoderOptions::default()
        .set_max_width(side)
        .set_max_height(side)
        .set_strict_mode(true)
        .jpeg_set_out_colorspace(ColorSpace::RGBA);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    let samples = decoder
        .decode()
        .map_err(|error| CodecError::corrupt(Format::Jpeg, error))?;
    let info = decoder
        .info()
        .ok_or_else(|| CodecError::corrupt(Format::Jpeg, "the frame header is missing"))?;
    to_rgba(
        Format::Jpeg,
        u32::from(info.width),
        u32::from(info.height),
        samples,
        4,
    )
}

fn png(bytes: &[u8], header: &Header) -> Result<Image, CodecError> {
    use png::Transformations;
    let corrupt = |error: png::DecodingError| CodecError::corrupt(Format::Png, error);
    let limits = png::Limits {
        bytes: budget_usize(header, 8),
    };
    let mut decoder = png::Decoder::new_with_limits(Cursor::new(bytes), limits);
    decoder.set_transformations(
        Transformations::EXPAND | Transformations::STRIP_16 | Transformations::ALPHA,
    );
    let mut reader = decoder.read_info().map_err(corrupt)?;
    let size = reader
        .output_buffer_size()
        .ok_or_else(|| CodecError::TooLarge("the PNG image does not fit in memory".into()))?;
    let mut samples = vec![0; size];
    let info = reader.next_frame(&mut samples).map_err(corrupt)?;
    samples.truncate(info.buffer_size());
    let channels = match info.color_type {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        png::ColorType::Indexed => 0,
    };
    if info.bit_depth != png::BitDepth::Eight {
        return Err(CodecError::Unsupported {
            format: Format::Png,
            operation: "decoding this bit depth",
        });
    }
    to_rgba(Format::Png, info.width, info.height, samples, channels)
}

fn webp(bytes: &[u8], header: &Header) -> Result<Image, CodecError> {
    let corrupt = |error: image_webp::DecodingError| CodecError::corrupt(Format::Webp, error);
    let mut decoder = image_webp::WebPDecoder::new(Cursor::new(bytes)).map_err(corrupt)?;
    decoder.set_memory_limit(budget_usize(header, 8));
    let (width, height) = decoder.dimensions();
    let size = decoder
        .output_buffer_size()
        .ok_or_else(|| CodecError::TooLarge("the WebP image does not fit in memory".into()))?;
    let mut samples = vec![0; size];
    decoder.read_image(&mut samples).map_err(corrupt)?;
    let channels = if decoder.has_alpha() { 4 } else { 3 };
    to_rgba(Format::Webp, width, height, samples, channels)
}

#[cfg(feature = "avif")]
fn avif_error(error: impl std::fmt::Display) -> CodecError {
    CodecError::corrupt(Format::Avif, error)
}

#[cfg(feature = "avif")]
fn avif(bytes: &[u8], limits: &Limits) -> Result<Image, CodecError> {
    use avif_decode::Image as Decoded;
    // The AV1 decoder allocates frames as large as the bitstream says, whatever `ispe` claimed,
    // so the bitstream's own maximum size is checked first.
    let mut reader = bytes;
    let parsed = avif_parse::read_avif(&mut reader).map_err(avif_error)?;
    let mut frames = vec![parsed.primary_item_metadata().map_err(avif_error)?];
    frames.extend(parsed.alpha_item_metadata().map_err(avif_error)?);
    drop(parsed);
    for frame in frames {
        crate::check_size(
            frame.max_frame_width.get(),
            frame.max_frame_height.get(),
            limits,
        )?;
    }
    let image = avif_decode::Decoder::from_avif(bytes)
        .and_then(avif_decode::Decoder::to_image)
        .map_err(avif_error)?;
    let (width, height, pixels): (usize, usize, Vec<u8>) = match image {
        Decoded::Rgb8(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| [pixel.r, pixel.g, pixel.b, 255])
                .collect(),
        ),
        Decoded::Rgba8(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| [pixel.r, pixel.g, pixel.b, pixel.a])
                .collect(),
        ),
        Decoded::Rgb16(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| [narrow(pixel.r), narrow(pixel.g), narrow(pixel.b), 255])
                .collect(),
        ),
        Decoded::Rgba16(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| {
                    [
                        narrow(pixel.r),
                        narrow(pixel.g),
                        narrow(pixel.b),
                        narrow(pixel.a),
                    ]
                })
                .collect(),
        ),
        Decoded::Gray8(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| {
                    let grey = pixel.value();
                    [grey, grey, grey, 255]
                })
                .collect(),
        ),
        Decoded::Gray16(image) => (
            image.width(),
            image.height(),
            image
                .rows()
                .flatten()
                .flat_map(|pixel| {
                    let grey = narrow(pixel.value());
                    [grey, grey, grey, 255]
                })
                .collect(),
        ),
    };
    let too_large = || CodecError::TooLarge("the AVIF image is too large".into());
    let width = u32::try_from(width).map_err(|_| too_large())?;
    let height = u32::try_from(height).map_err(|_| too_large())?;
    to_rgba(Format::Avif, width, height, pixels, 4)
}

#[cfg(not(feature = "avif"))]
fn avif(_bytes: &[u8], _limits: &Limits) -> Result<Image, CodecError> {
    Err(CodecError::Unsupported {
        format: Format::Avif,
        operation: "decoding",
    })
}

fn jxl(bytes: &[u8], header: &Header) -> Result<Image, CodecError> {
    use jxl_oxide::{AllocTracker, JxlImage, JxlThreadPool};
    let corrupt =
        |error: Box<dyn std::error::Error + Send + Sync>| CodecError::corrupt(Format::Jxl, error);
    // The decoder works in 32-bit floats per channel, with room for one more copy.
    let image = JxlImage::builder()
        .pool(JxlThreadPool::none())
        .alloc_tracker(AllocTracker::with_limit(budget_usize(header, 40)))
        .read(bytes)
        .map_err(corrupt)?;
    if image.pixel_format().has_black() {
        return Err(CodecError::Unsupported {
            format: Format::Jxl,
            operation: "decoding CMYK images",
        });
    }
    if image.num_loaded_keyframes() == 0 {
        return Err(CodecError::corrupt(
            Format::Jxl,
            "the file has no complete frame",
        ));
    }
    let render = image.render_frame(0).map_err(corrupt)?;
    let mut stream = render.stream();
    let (width, height) = (stream.width(), stream.height());
    let channels = usize_of(stream.channels());
    let size = Image::expected_len(width, height)
        .map(|length| length / 4 * channels)
        .ok_or_else(|| CodecError::TooLarge("the JPEG XL image is too large".into()))?;
    let mut samples = vec![0u8; size];
    let written = stream.write_to_buffer(&mut samples);
    samples.truncate(written);
    to_rgba(Format::Jxl, width, height, samples, channels)
}

fn qoi(bytes: &[u8]) -> Result<Image, CodecError> {
    let corrupt = |error: qoi::Error| CodecError::corrupt(Format::Qoi, error);
    let mut decoder = qoi::Decoder::new(bytes)
        .map_err(corrupt)?
        .with_channels(qoi::Channels::Rgba);
    let (width, height) = (decoder.header().width, decoder.header().height);
    let samples = decoder.decode_to_vec().map_err(corrupt)?;
    to_rgba(Format::Qoi, width, height, samples, 4)
}

/// The first frame, drawn on a transparent canvas the size of the logical screen.
fn gif(bytes: &[u8], header: &Header) -> Result<Image, CodecError> {
    use std::num::NonZeroU64;
    let corrupt = |error: gif::DecodingError| CodecError::corrupt(Format::Gif, error);
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    options.set_memory_limit(gif::MemoryLimit::Bytes(
        NonZeroU64::new(budget(header, 4)).unwrap_or(NonZeroU64::MIN),
    ));
    let mut decoder = options.read_info(bytes).map_err(corrupt)?;
    let (width, height) = (u32::from(decoder.width()), u32::from(decoder.height()));
    let length = Image::expected_len(width, height)
        .ok_or_else(|| CodecError::TooLarge("the GIF image is too large".into()))?;
    let mut pixels = vec![0u8; length];
    let frame = decoder
        .read_next_frame()
        .map_err(corrupt)?
        .ok_or_else(|| CodecError::corrupt(Format::Gif, "the file has no frames"))?;
    let canvas_width = usize_of(width);
    let canvas_height = usize_of(height);
    let frame_width = usize::from(frame.width);
    let left = usize::from(frame.left);
    let top = usize::from(frame.top);
    if frame_width == 0 {
        return Ok(Image {
            width,
            height,
            pixels,
        });
    }
    for (row, source) in frame.buffer.chunks_exact(frame_width * 4).enumerate() {
        let y = top + row;
        if y >= canvas_height || left >= canvas_width {
            break;
        }
        let visible = frame_width.min(canvas_width - left);
        let start = (y * canvas_width + left) * 4;
        pixels[start..start + visible * 4].copy_from_slice(&source[..visible * 4]);
    }
    Ok(Image {
        width,
        height,
        pixels,
    })
}

#[cfg(feature = "heic")]
fn heic(bytes: &[u8], limits: &Limits) -> Result<Image, CodecError> {
    use zune_core::bytestream::ZCursor;
    use zune_core::colorspace::ColorSpace;
    use zune_core::options::DecoderOptions;
    let side = usize_of(limits.max_dimension);
    let options = DecoderOptions::default()
        .hvec_set_use_videotoolbox(false)
        .set_max_width(side)
        .set_max_height(side)
        .set_hevc_max_mdat_size(bytes.len());
    let mut decoder = zune_heic::HeifDecoder::new_with_options(ZCursor::new(bytes), options);
    let samples = decoder
        .decode()
        .map_err(|error| CodecError::corrupt(Format::Heic, error))?;
    let missing = || CodecError::corrupt(Format::Heic, "the image size is missing");
    let width = decoder.width().ok_or_else(missing)?;
    let height = decoder.height().ok_or_else(missing)?;
    let channels = match decoder.colorspace() {
        Some(ColorSpace::Luma) => 1,
        Some(ColorSpace::LumaA) => 2,
        Some(ColorSpace::RGB) => 3,
        Some(ColorSpace::RGBA) => 4,
        _ => 0,
    };
    let too_large = || CodecError::TooLarge("the HEIC image is too large".into());
    let width = u32::try_from(width).map_err(|_| too_large())?;
    let height = u32::try_from(height).map_err(|_| too_large())?;
    let mut image = to_rgba(Format::Heic, width, height, samples, channels)?;
    if decoder.is_alpha_premultiplied() {
        unpremultiply(&mut image.pixels);
    }
    Ok(image)
}

#[cfg(not(feature = "heic"))]
fn heic(_bytes: &[u8], _limits: &Limits) -> Result<Image, CodecError> {
    Err(CodecError::Unsupported {
        format: Format::Heic,
        operation: "decoding",
    })
}

fn bmp(bytes: &[u8], limits: &Limits) -> Result<Image, CodecError> {
    use zune_core::bytestream::ZCursor;
    use zune_core::colorspace::ColorSpace;
    use zune_core::options::DecoderOptions;
    let side = usize_of(limits.max_dimension);
    let options = DecoderOptions::default()
        .set_max_width(side)
        .set_max_height(side);
    let mut decoder = zune_bmp::BmpDecoder::new_with_options(ZCursor::new(bytes), options);
    let samples = decoder
        .decode()
        .map_err(|error| CodecError::corrupt(Format::Bmp, format!("{error:?}")))?;
    let (width, height) = decoder
        .dimensions()
        .ok_or_else(|| CodecError::corrupt(Format::Bmp, "the image size is missing"))?;
    let channels = match decoder.colorspace() {
        Some(ColorSpace::Luma) => 1,
        Some(ColorSpace::LumaA) => 2,
        Some(ColorSpace::RGB) => 3,
        Some(ColorSpace::RGBA) => 4,
        _ => 0,
    };
    let too_large = || CodecError::TooLarge("the BMP image is too large".into());
    let width = u32::try_from(width).map_err(|_| too_large())?;
    let height = u32::try_from(height).map_err(|_| too_large())?;
    to_rgba(Format::Bmp, width, height, samples, channels)
}

/// The first image, turned upright by its orientation tag.
fn tiff(bytes: &[u8], header: &Header) -> Result<Image, CodecError> {
    use tiff::ColorType;
    use tiff::decoder::{Decoder, DecodingResult};
    let corrupt = |error: tiff::TiffError| CodecError::corrupt(Format::Tiff, error);
    let unsupported = || CodecError::Unsupported {
        format: Format::Tiff,
        operation: "decoding this colour type",
    };
    let mut tiff_limits = tiff::decoder::Limits::default();
    tiff_limits.decoding_buffer_size = budget_usize(header, 8);
    let mut decoder = Decoder::new(Cursor::new(bytes))
        .map_err(corrupt)?
        .with_limits(tiff_limits);
    let (width, height) = decoder.dimensions().map_err(corrupt)?;
    let colour_type = decoder.colortype().map_err(corrupt)?;
    let samples = match decoder.read_image().map_err(corrupt)? {
        DecodingResult::U8(samples) => samples,
        DecodingResult::U16(samples) => samples.into_iter().map(narrow).collect(),
        _ => return Err(unsupported()),
    };
    let (samples, channels) = match colour_type {
        ColorType::Gray(8 | 16) => (samples, 1),
        ColorType::GrayA(8 | 16) => (samples, 2),
        ColorType::RGB(8 | 16) => (samples, 3),
        ColorType::RGBA(8 | 16) => (samples, 4),
        ColorType::CMYK(8 | 16) => (cmyk_to_rgb(&samples, 4), 3),
        ColorType::CMYKA(8 | 16) => (cmyk_to_rgb(&samples, 5), 4),
        _ => return Err(unsupported()),
    };
    let image = to_rgba(Format::Tiff, width, height, samples, channels)?;
    Ok(crate::orient::apply(
        image,
        crate::header::tiff_orientation(bytes),
    ))
}

/// Converts CMYK samples, with or without a trailing alpha, to RGB or RGBA.
fn cmyk_to_rgb(samples: &[u8], channels: usize) -> Vec<u8> {
    samples
        .chunks_exact(channels)
        .flat_map(|pixel| {
            let black = 255 - u32::from(pixel[3]);
            let ink = |value: u8| ((255 - u32::from(value)) * black / 255) as u8;
            let rgb = [ink(pixel[0]), ink(pixel[1]), ink(pixel[2])];
            rgb.into_iter().chain(pixel.get(4).copied())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sixteen_bit_samples_round_to_the_nearest_byte() {
        assert_eq!(narrow(0), 0);
        assert_eq!(narrow(65_535), 255);
        assert_eq!(narrow(32_896), 128);
        assert_eq!(narrow(128), 0);
        assert_eq!(narrow(129), 1);
    }

    #[test]
    fn premultiplied_colours_are_restored() {
        let mut pixels = vec![64, 32, 0, 128, 10, 20, 30, 255, 9, 9, 9, 0];
        unpremultiply(&mut pixels);
        assert_eq!(pixels, [128, 64, 0, 128, 10, 20, 30, 255, 9, 9, 9, 0]);
    }

    #[test]
    fn every_channel_layout_becomes_rgba() {
        let grey = to_rgba(Format::Png, 2, 1, vec![10, 20], 1).expect("grey");
        assert_eq!(grey.pixels, [10, 10, 10, 255, 20, 20, 20, 255]);
        let grey_alpha = to_rgba(Format::Png, 1, 1, vec![10, 5], 2).expect("grey and alpha");
        assert_eq!(grey_alpha.pixels, [10, 10, 10, 5]);
        let rgb = to_rgba(Format::Png, 1, 1, vec![1, 2, 3], 3).expect("rgb");
        assert_eq!(rgb.pixels, [1, 2, 3, 255]);
        assert!(matches!(
            to_rgba(Format::Png, 2, 2, vec![0; 3], 1),
            Err(CodecError::Corrupt(_))
        ));
    }

    #[test]
    fn cmyk_converts_to_rgb() {
        assert_eq!(
            cmyk_to_rgb(&[0, 0, 0, 0, 255, 255, 255, 0], 4),
            [255, 255, 255, 0, 0, 0]
        );
        assert_eq!(cmyk_to_rgb(&[0, 255, 255, 0, 7], 5), [255, 0, 0, 7]);
    }
}
