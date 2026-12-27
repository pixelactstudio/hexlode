//! The only module that calls `hexlode_codecs`. It converts between the codec crate's types and
//! the engine's, so a change in the codec interface stays in this file.

use std::sync::Arc;

use hexlode_codecs as codecs;
use hexlode_format::ItemFormat;
use hexlode_format::catalogue::output::{ChromaSubsampling, EncoderSettings};
use hexlode_format::catalogue::{StripMetadataSettings, StripMode};

use crate::compat::LOSSLESS_AVIF;
use crate::error::{NodeError, codes};
use crate::item::{ImageMetadata, MetadataPart};
use crate::limits::ItemLimits;
use crate::pixels::Pixels;

/// What a file's header says about its image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Probe {
    pub format: ItemFormat,
    pub width: u32,
    pub height: u32,
    /// The orientation still to apply to decoded pixels, 1 to 8.
    pub orientation: u16,
}

fn item_format(format: codecs::Format) -> Option<ItemFormat> {
    Some(match format {
        codecs::Format::Jpeg => ItemFormat::Jpeg,
        codecs::Format::Png => ItemFormat::Png,
        codecs::Format::Webp => ItemFormat::Webp,
        codecs::Format::Avif => ItemFormat::Avif,
        codecs::Format::Jxl => ItemFormat::Jxl,
        codecs::Format::Qoi => ItemFormat::Qoi,
        codecs::Format::Heic => ItemFormat::Heic,
        // The browser does not take GIF, BMP or TIFF files, so neither does the native engine.
        codecs::Format::Gif | codecs::Format::Bmp | codecs::Format::Tiff => return None,
    })
}

fn codec_format(format: ItemFormat) -> Option<codecs::Format> {
    Some(match format {
        ItemFormat::Jpeg => codecs::Format::Jpeg,
        ItemFormat::Png => codecs::Format::Png,
        ItemFormat::Webp => codecs::Format::Webp,
        ItemFormat::Avif => codecs::Format::Avif,
        ItemFormat::Jxl => codecs::Format::Jxl,
        ItemFormat::Qoi => codecs::Format::Qoi,
        ItemFormat::Heic => codecs::Format::Heic,
        ItemFormat::Json | ItemFormat::Text | ItemFormat::Pdf | ItemFormat::Ico => return None,
    })
}

fn codec_error(error: &codecs::CodecError) -> NodeError {
    match error {
        codecs::CodecError::Unsupported { format, operation } => {
            let name = item_format(*format).map_or("this format", ItemFormat::label);
            NodeError::new(
                codes::UNSUPPORTED_FORMAT,
                format!("{operation} is not supported for {name}."),
            )
        }
        codecs::CodecError::TooLarge(detail) => NodeError::new(
            codes::INVALID_DIMENSIONS,
            format!("The image is too large: {detail}"),
        ),
        codecs::CodecError::Corrupt(detail) => NodeError::new(
            codes::DAMAGED,
            format!("The image is damaged or incomplete: {detail}"),
        ),
        codecs::CodecError::Io(detail) => NodeError::new(
            codes::CODEC_FAILED,
            format!("The image could not be processed: {detail}"),
        ),
    }
}

fn unsupported(format: ItemFormat, operation: &str) -> NodeError {
    NodeError::new(
        codes::UNSUPPORTED_FORMAT,
        format!("{operation} is not supported for {}.", format.label()),
    )
}

/// Whether this build can decode a format.
pub(crate) fn can_decode(format: ItemFormat) -> bool {
    codec_format(format).is_some_and(codecs::can_decode)
}

/// Whether this build can encode a format.
pub(crate) fn can_encode(format: ItemFormat) -> bool {
    format != ItemFormat::Heic && codec_format(format).is_some_and(codecs::can_encode)
}

/// Reads a file's format, size and orientation without decoding its pixels.
pub(crate) fn probe(bytes: &[u8]) -> Result<Probe, NodeError> {
    let sniffed = codecs::sniff(bytes).ok_or_else(|| {
        NodeError::new(
            codes::UNSUPPORTED_FORMAT,
            "This file is not an image Hexlode can read.",
        )
    })?;
    let Some(format) = item_format(sniffed) else {
        return Err(NodeError::new(
            codes::UNSUPPORTED_FORMAT,
            "Hexlode does not take GIF, BMP or TIFF files.",
        ));
    };
    let header = codecs::read_header(bytes).map_err(|error| codec_error(&error))?;
    Ok(Probe {
        format,
        width: header.width,
        height: header.height,
        orientation: if (1..=8).contains(&header.orientation) {
            header.orientation
        } else {
            1
        },
    })
}

/// Decodes a file to pixels in stored orientation.
pub(crate) fn decode(bytes: &[u8], limits: &ItemLimits) -> Result<Pixels, NodeError> {
    let codec_limits = codecs::Limits {
        max_bytes: limits.max_input_bytes,
        max_pixels: limits.max_decode_bytes / 4,
        max_dimension: limits.max_dimension,
    };
    let decoded = codecs::decode(bytes, &codec_limits).map_err(|error| codec_error(&error))?;
    let codecs::Image {
        width,
        height,
        pixels,
    } = decoded.image;
    if !limits.allows_size(width, height) {
        return Err(NodeError::new(
            codes::INVALID_DIMENSIONS,
            "The image is larger than Hexlode can open.",
        ));
    }
    Pixels::new(width, height, pixels).ok_or_else(|| {
        NodeError::new(
            codes::CODEC_FAILED,
            "The decoder returned pixels of the wrong size.",
        )
    })
}

fn block(bytes: Option<Vec<u8>>) -> Option<Arc<[u8]>> {
    bytes.filter(|bytes| !bytes.is_empty()).map(Arc::from)
}

fn engine_metadata(metadata: codecs::Metadata) -> ImageMetadata {
    let codecs::Metadata { exif, xmp, icc } = metadata;
    ImageMetadata {
        exif: block(exif),
        xmp: block(xmp),
        icc: block(icc),
    }
}

fn codec_metadata(metadata: &ImageMetadata) -> codecs::Metadata {
    let copy = |block: &Option<Arc<[u8]>>| block.as_ref().map(|bytes| bytes.to_vec());
    codecs::Metadata {
        exif: copy(&metadata.exif),
        xmp: copy(&metadata.xmp),
        icc: copy(&metadata.icc),
    }
}

/// The metadata blocks of a file. A file whose metadata cannot be read has none, as the
/// browser's `readMetadata` treats it.
pub(crate) fn read_metadata(bytes: &[u8]) -> ImageMetadata {
    codecs::metadata::read(bytes).map_or_else(|_| ImageMetadata::default(), engine_metadata)
}

/// An encoded file, and the metadata parts its format could not hold.
pub(crate) struct Encoded {
    pub bytes: Vec<u8>,
    pub dropped: Vec<MetadataPart>,
}

fn metadata_part(part: codecs::MetadataPart) -> MetadataPart {
    match part {
        codecs::MetadataPart::Exif => MetadataPart::Exif,
        codecs::MetadataPart::Xmp => MetadataPart::Xmp,
        codecs::MetadataPart::Icc => MetadataPart::Icc,
    }
}

/// Encodes pixels with the encoder settings, then writes the metadata into the new file where
/// the format holds it.
pub(crate) fn encode(
    pixels: &Pixels,
    settings: &EncoderSettings,
    metadata: &ImageMetadata,
) -> Result<Encoded, NodeError> {
    let format = settings.format();
    let Some(target) = codec_format(format).filter(|_| can_encode(format)) else {
        return Err(unsupported(format, "Encoding"));
    };
    if matches!(settings, EncoderSettings::Avif(avif) if avif.lossless) {
        return Err(NodeError::new(codes::UNSUPPORTED_FORMAT, LOSSLESS_AVIF));
    }
    let mut options = codecs::EncodeOptions::new(target);
    let byte = |value: u32| Some(value.min(u32::from(u8::MAX)) as u8);
    match settings {
        EncoderSettings::Jpeg(jpeg) => {
            options.quality = byte(jpeg.quality);
            options.progressive = Some(jpeg.progressive);
            options.full_chroma = jpeg.chroma_subsampling == ChromaSubsampling::Yuv444;
        }
        EncoderSettings::Webp(webp) => {
            options.quality = byte(webp.quality);
            options.lossless = webp.lossless;
            options.effort = byte(webp.effort);
            options.near_lossless = byte(webp.near_lossless);
            options.sharp_yuv = webp.sharp_yuv;
        }
        // The AVIF encoder always writes 4:4:4, which keeps all the colour detail 4:2:0 would
        // halve, so `chroma_subsampling` and `sharp_yuv` have nothing to change.
        EncoderSettings::Avif(avif) => {
            options.quality = byte(avif.quality);
            options.effort = byte(avif.effort);
        }
        EncoderSettings::Jxl(jxl) => {
            options.quality = byte(jxl.quality);
            options.lossless = jxl.lossless;
            options.effort = byte(jxl.effort);
            options.progressive = Some(jxl.progressive);
        }
        EncoderSettings::Png(png) => {
            options.lossless = true;
            options.effort = byte(png.optimisation_level);
            options.interlace = png.interlace;
        }
        EncoderSettings::Qoi => options.lossless = true,
    }
    let image = codecs::Image {
        width: pixels.width,
        height: pixels.height,
        pixels: pixels.data.clone(),
    };
    let bytes = codecs::encode(&image, &options).map_err(|error| codec_error(&error))?;
    if metadata.is_empty() {
        return Ok(Encoded {
            bytes,
            dropped: Vec::new(),
        });
    }
    let written = codecs::metadata::write(&bytes, &codec_metadata(metadata))
        .map_err(|error| codec_error(&error))?;
    Ok(Encoded {
        bytes: written.bytes,
        dropped: written.dropped.into_iter().map(metadata_part).collect(),
    })
}

/// Removes metadata from an encoded file, as Strip metadata does.
pub(crate) fn strip(bytes: &[u8], settings: &StripMetadataSettings) -> Result<Vec<u8>, NodeError> {
    let keep = codecs::metadata::StripKeep {
        mode: match settings.mode {
            StripMode::All => codecs::metadata::StripMode::All,
            StripMode::Location => codecs::metadata::StripMode::Location,
            StripMode::Copyright => codecs::metadata::StripMode::Copyright,
        },
        keep_colour_profile: settings.keep_colour_profile,
    };
    codecs::metadata::strip(bytes, &keep).map_err(|error| codec_error(&error))
}

/// Replaces the metadata of an encoded file without re-encoding it, reporting the parts its
/// format could not hold.
pub(crate) fn write_metadata(bytes: &[u8], metadata: &ImageMetadata) -> Result<Encoded, NodeError> {
    let written = codecs::metadata::write(bytes, &codec_metadata(metadata))
        .map_err(|error| codec_error(&error))?;
    Ok(Encoded {
        bytes: written.bytes,
        dropped: written.dropped.into_iter().map(metadata_part).collect(),
    })
}

/// The metadata with the artist and copyright set in its EXIF block, which is made when there is
/// none. Empty fields leave the block's value as it is (`setExifText`).
pub(crate) fn with_copyright(
    metadata: &ImageMetadata,
    artist: &str,
    copyright: &str,
) -> Result<ImageMetadata, NodeError> {
    let fields = codecs::MetadataFields {
        artist: artist.to_owned(),
        copyright: copyright.to_owned(),
    };
    codecs::metadata::with_fields(&codec_metadata(metadata), &fields)
        .map(engine_metadata)
        .map_err(|error| codec_error(&error))
}

/// Makes a PNG file smaller without changing its pixels or metadata, at oxipng `level` 0 to 6,
/// with Adam7 interlacing on or off.
pub(crate) fn optimize_png(
    bytes: &[u8],
    level: u32,
    interlace: bool,
) -> Result<Vec<u8>, NodeError> {
    codecs::optimize_png(bytes, level.min(6) as u8, interlace).map_err(|error| codec_error(&error))
}

#[cfg(test)]
mod tests {
    use hexlode_format::catalogue::output::{
        AvifSettings, JpegSettings, JxlSettings, PngSettings, WebpSettings,
    };

    use super::*;
    use crate::source::tests::halves;

    fn encoded(pixels: &Pixels, settings: &EncoderSettings) -> Vec<u8> {
        encode(pixels, settings, &ImageMetadata::default())
            .unwrap()
            .bytes
    }

    /// A 64 by 64 picture with more colours than a palette holds.
    fn noisy() -> Pixels {
        let mut state = 0x1234_5678_u32;
        let data = (0..64 * 64)
            .flat_map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                let [red, green, blue, _] = state.to_le_bytes();
                [red, green, blue, 255]
            })
            .collect();
        Pixels::new(64, 64, data).unwrap()
    }

    #[test]
    fn jpeg_settings_reach_the_encoder() {
        for (progressive, chroma_subsampling, marker, sampling) in [
            (true, ChromaSubsampling::Yuv420, 0xc2, 0x22),
            (false, ChromaSubsampling::Yuv444, 0xc0, 0x11),
        ] {
            let bytes = encoded(
                &halves(16, 16),
                &EncoderSettings::Jpeg(JpegSettings {
                    quality: 80,
                    progressive,
                    chroma_subsampling,
                }),
            );
            let frame = bytes
                .windows(2)
                .position(|pair| pair == [0xff, marker])
                .unwrap();
            // Past the marker, length, precision, size, component count and first component id.
            assert_eq!(bytes[frame + 11], sampling);
        }
    }

    #[test]
    fn lossless_avif_says_what_to_do_instead() {
        let Some(EncoderSettings::Avif(avif)) = EncoderSettings::default_for(ItemFormat::Avif)
        else {
            panic!("AVIF has settings");
        };
        let lossless = EncoderSettings::Avif(AvifSettings {
            lossless: true,
            ..avif
        });
        let error = encode(&halves(4, 4), &lossless, &ImageMetadata::default())
            .err()
            .unwrap();
        assert_eq!(error.code, codes::UNSUPPORTED_FORMAT);
        assert!(
            error.message.contains("Turn Lossless off"),
            "{}",
            error.message
        );
    }

    #[test]
    fn webp_png_and_jxl_settings_reach_their_encoders() {
        let webp = |near_lossless| {
            encoded(
                &noisy(),
                &EncoderSettings::Webp(WebpSettings {
                    quality: 80,
                    lossless: true,
                    effort: 4,
                    near_lossless,
                    sharp_yuv: false,
                }),
            )
        };
        assert_ne!(webp(0), webp(100));
        let lossy = |sharp_yuv| {
            encoded(
                &noisy(),
                &EncoderSettings::Webp(WebpSettings {
                    quality: 80,
                    lossless: false,
                    effort: 4,
                    near_lossless: 100,
                    sharp_yuv,
                }),
            )
        };
        assert_ne!(lossy(true), lossy(false));
        let jxl = |progressive| {
            encoded(
                &noisy(),
                &EncoderSettings::Jxl(JxlSettings {
                    quality: 80,
                    lossless: false,
                    effort: 7,
                    progressive,
                }),
            )
        };
        assert_ne!(jxl(true), jxl(false));
        for interlace in [false, true] {
            let png = encoded(
                &noisy(),
                &EncoderSettings::Png(PngSettings {
                    optimisation_level: 1,
                    interlace,
                }),
            );
            // The interlace byte of the IHDR chunk.
            assert_eq!(png[28], u8::from(interlace));
        }
    }
}
