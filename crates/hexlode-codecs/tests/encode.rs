//! Encoding every writable format, decoding the result and checking it.

mod common;

use common::{assert_halves, assert_photo_exif, decoded, fixture, halves, photo_exif};
use hexlode_codecs::{
    CodecError, EncodeOptions, Format, Image, Metadata, can_encode, encode, metadata, optimize_png,
    sniff,
};

const LOSSY: u8 = 40;

/// Encodes with `options`, checks the file is recognised as `options.format`, and decodes it.
fn round_trip(image: &Image, options: &EncodeOptions) -> hexlode_codecs::Decoded {
    let bytes =
        encode(image, options).unwrap_or_else(|error| panic!("{:?}: {error}", options.format));
    assert_eq!(sniff(&bytes), Some(options.format));
    let decoded = decoded(&bytes);
    assert_eq!(decoded.format, options.format);
    assert_eq!(decoded.orientation, 1);
    decoded
}

fn lossless(format: Format) -> EncodeOptions {
    EncodeOptions {
        lossless: true,
        ..EncodeOptions::new(format)
    }
}

/// A 64 × 64 picture full of detail, so quality settings change the file size.
fn detailed() -> Image {
    let mut pixels = Vec::with_capacity(64 * 64 * 4);
    let mut state: u32 = 0x1234_5678;
    for y in 0..64u32 {
        for x in 0..64u32 {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            let noise = (state & 0x3f) as u8;
            pixels.extend_from_slice(&[
                (x * 4) as u8 ^ noise,
                (y * 4) as u8,
                ((x + y) * 2) as u8 ^ noise,
                255,
            ]);
        }
    }
    Image {
        width: 64,
        height: 64,
        pixels,
    }
}

#[test]
fn writable_formats() {
    for format in Format::ALL {
        let expected = matches!(
            format,
            Format::Jpeg | Format::Png | Format::Webp | Format::Avif | Format::Jxl | Format::Qoi
        );
        assert_eq!(can_encode(format), expected, "{format}");
    }
}

#[test]
fn jpeg_round_trip() {
    let decoded = round_trip(&halves(false), &EncodeOptions::new(Format::Jpeg));
    assert_halves(&decoded.image, LOSSY, false);
    assert!(decoded.metadata.is_empty());
}

#[test]
fn jpeg_drops_alpha() {
    let decoded = round_trip(&halves(true), &EncodeOptions::new(Format::Jpeg));
    assert!(!decoded.image.has_alpha());
}

#[test]
fn png_round_trip_is_exact() {
    for effort in [None, Some(0), Some(6)] {
        let options = EncodeOptions {
            effort,
            ..EncodeOptions::new(Format::Png)
        };
        for alpha in [false, true] {
            let image = halves(alpha);
            let decoded = round_trip(&image, &options);
            assert_eq!(decoded.image, image, "effort {effort:?}, alpha {alpha}");
        }
    }
}

#[test]
fn lossy_webp_round_trip() {
    let decoded = round_trip(&halves(false), &EncodeOptions::new(Format::Webp));
    assert_halves(&decoded.image, LOSSY, false);
}

#[test]
fn lossless_webp_round_trip_is_exact() {
    for alpha in [false, true] {
        let image = halves(alpha);
        let decoded = round_trip(&image, &lossless(Format::Webp));
        assert_eq!(decoded.image, image, "alpha {alpha}");
    }
}

#[test]
fn lossy_webp_keeps_alpha() {
    let decoded = round_trip(&halves(true), &EncodeOptions::new(Format::Webp));
    assert_halves(&decoded.image, LOSSY, true);
}

#[test]
fn avif_round_trip() {
    let decoded = round_trip(&halves(false), &EncodeOptions::new(Format::Avif));
    assert_halves(&decoded.image, LOSSY, false);
    assert!(!decoded.image.has_alpha());
}

#[test]
fn avif_keeps_alpha() {
    let decoded = round_trip(&halves(true), &EncodeOptions::new(Format::Avif));
    assert_eq!((decoded.image.width, decoded.image.height), (48, 32));
    assert!(common::pixel(&decoded.image, 6, 4)[3] < 16);
    assert!(common::pixel(&decoded.image, 6, 28)[3] > 240);
    common::assert_near(&decoded.image, 6, 28, common::RED, LOSSY);
}

#[test]
fn avif_lossless_is_unsupported() {
    let result = encode(&halves(false), &lossless(Format::Avif));
    assert_eq!(
        result,
        Err(CodecError::Unsupported {
            format: Format::Avif,
            operation: "lossless encoding"
        })
    );
}

#[test]
fn jxl_round_trip() {
    let decoded = round_trip(&halves(false), &EncodeOptions::new(Format::Jxl));
    assert_halves(&decoded.image, LOSSY, false);
    assert!(!decoded.image.has_alpha());
}

#[test]
fn jxl_keeps_alpha() {
    let decoded = round_trip(&halves(true), &EncodeOptions::new(Format::Jxl));
    assert_halves(&decoded.image, LOSSY, true);
}

#[test]
fn lossless_jxl_round_trip_is_exact() {
    let image = halves(false);
    let decoded = round_trip(&image, &lossless(Format::Jxl));
    assert_eq!(decoded.image, image);
}

#[test]
fn qoi_round_trip_is_exact() {
    for alpha in [false, true] {
        let image = halves(alpha);
        let decoded = round_trip(&image, &EncodeOptions::new(Format::Qoi));
        assert_eq!(decoded.image, image, "alpha {alpha}");
    }
}

#[test]
fn lower_quality_gives_smaller_files() {
    let image = detailed();
    for format in [Format::Jpeg, Format::Webp, Format::Avif, Format::Jxl] {
        let size = |quality: u8| {
            let options = EncodeOptions {
                quality: Some(quality),
                ..EncodeOptions::new(format)
            };
            encode(&image, &options).expect("encodes").len()
        };
        assert!(size(10) < size(95), "{format}");
    }
}

#[test]
fn out_of_range_settings_are_clamped() {
    let image = halves(false);
    for format in [
        Format::Jpeg,
        Format::Png,
        Format::Webp,
        Format::Avif,
        Format::Jxl,
    ] {
        for (quality, effort) in [(0, 0), (255, 255)] {
            let options = EncodeOptions {
                quality: Some(quality),
                effort: Some(effort),
                ..EncodeOptions::new(format)
            };
            let decoded = round_trip(&image, &options);
            assert_eq!(
                (decoded.image.width, decoded.image.height),
                (48, 32),
                "{format}"
            );
        }
    }
}

#[test]
fn input_only_formats_cannot_be_written() {
    for format in [Format::Gif, Format::Heic, Format::Bmp, Format::Tiff] {
        assert_eq!(
            encode(&halves(false), &EncodeOptions::new(format)),
            Err(CodecError::Unsupported {
                format,
                operation: "encoding"
            })
        );
    }
}

#[test]
fn bad_pixel_buffers_are_refused() {
    let empty = Image {
        width: 0,
        height: 0,
        pixels: Vec::new(),
    };
    let short = Image {
        width: 4,
        height: 4,
        pixels: vec![0; 15],
    };
    for format in [
        Format::Jpeg,
        Format::Png,
        Format::Webp,
        Format::Avif,
        Format::Jxl,
        Format::Qoi,
    ] {
        for image in [&empty, &short] {
            let result = encode(image, &EncodeOptions::new(format));
            assert!(
                matches!(result, Err(CodecError::Corrupt(_))),
                "{format}: {result:?}"
            );
        }
    }
}

fn metadata_to_embed(icc: bool) -> Metadata {
    Metadata {
        exif: Some(photo_exif()),
        xmp: Some(
            b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><dc:rights>(c) Ada</dc:rights></x:xmpmeta>"
                .to_vec(),
        ),
        icc: icc.then(|| (0..300u16).map(|index| (index % 251) as u8).collect()),
    }
}

#[test]
fn metadata_is_written_into_the_file() {
    for (format, keeps_icc) in [
        (Format::Jpeg, true),
        (Format::Png, true),
        (Format::Webp, true),
        (Format::Jxl, false),
    ] {
        let embedded = metadata_to_embed(true);
        let options = EncodeOptions {
            metadata: Some(embedded.clone()),
            ..EncodeOptions::new(format)
        };
        let decoded = round_trip(&halves(false), &options);
        assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
        assert_eq!(decoded.metadata.xmp, embedded.xmp, "{format}");
        let expected_icc = if keeps_icc { embedded.icc } else { None };
        assert_eq!(decoded.metadata.icc, expected_icc, "{format}");
    }
}

#[test]
fn avif_holds_only_exif() {
    let options = EncodeOptions {
        metadata: Some(metadata_to_embed(false)),
        ..EncodeOptions::new(Format::Avif)
    };
    let decoded = round_trip(&halves(false), &options);
    assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
    assert_eq!(decoded.metadata.xmp, None);
}

#[test]
fn avif_exif_is_written_upright() {
    let oriented = metadata::set_exif_orientation(&photo_exif(), 6);
    let options = EncodeOptions {
        metadata: Some(Metadata {
            exif: Some(oriented),
            ..Metadata::default()
        }),
        ..EncodeOptions::new(Format::Avif)
    };
    let decoded = round_trip(&halves(false), &options);
    assert_eq!(
        metadata::parse_exif(decoded.metadata.exif.as_deref()).orientation,
        1
    );
}

#[test]
fn qoi_holds_no_metadata() {
    let options = EncodeOptions {
        metadata: Some(metadata_to_embed(true)),
        ..EncodeOptions::new(Format::Qoi)
    };
    let decoded = round_trip(&halves(false), &options);
    assert!(decoded.metadata.is_empty());
}

#[test]
fn png_optimisation_keeps_pixels_and_metadata() {
    let source = fixture("location.png");
    let before = decoded(&source);
    for level in [0, 2, 6, 200] {
        let optimised = optimize_png(&source, level).expect("optimises");
        let after = decoded(&optimised);
        assert_eq!(after.image, before.image, "level {level}");
        assert_eq!(after.metadata, before.metadata, "level {level}");
    }
}

#[test]
fn png_optimisation_refuses_other_formats() {
    let result = optimize_png(&fixture("photo.jpg"), 2);
    assert!(matches!(result, Err(CodecError::Corrupt(_))), "{result:?}");
}
