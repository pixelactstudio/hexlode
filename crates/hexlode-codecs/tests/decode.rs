//! Decoding every fixture: format, size, alpha, orientation, pixels and metadata.

mod common;

use common::{
    BLUE, GREEN, RED, TRANSPARENT_GIF, WHITE, assert_halves, assert_near, assert_photo_exif, bmp,
    decoded, fixture, pixel, tiff,
};
use hexlode_codecs::{
    CodecError, Format, Limits, can_decode, decode, metadata, orient, read_header, sniff,
};

/// Lossy fixtures are compared with this much room per channel.
const LOSSY: u8 = 40;

#[test]
fn every_format_decodes_in_the_default_build() {
    for format in Format::ALL {
        assert!(can_decode(format), "{format} should decode");
    }
}

#[test]
fn fixtures_are_recognised_by_their_bytes() {
    for (name, format) in [
        ("photo.jpg", Format::Jpeg),
        ("photo.png", Format::Png),
        ("photo.webp", Format::Webp),
        ("alpha.webp", Format::Webp),
        ("photo.avif", Format::Avif),
        ("photo.jxl", Format::Jxl),
        ("photo.qoi", Format::Qoi),
        ("photo.heic", Format::Heic),
        ("grid.heic", Format::Heic),
    ] {
        assert_eq!(sniff(&fixture(name)), Some(format), "{name}");
    }
    assert_eq!(sniff(TRANSPARENT_GIF), Some(Format::Gif));
    assert_eq!(sniff(&bmp(&[&[[0, 0, 0]]])), Some(Format::Bmp));
    assert_eq!(sniff(&tiff(1, 1, 1, &[[0, 0, 0]])), Some(Format::Tiff));
    assert_eq!(sniff(b"not an image"), None);
    assert_eq!(sniff(&[]), None);
}

#[test]
fn headers_match_the_decoded_images() {
    for name in [
        "photo.jpg",
        "oriented.jpg",
        "plain.jpg",
        "photo.png",
        "location.png",
        "alpha.png",
        "photo.webp",
        "alpha.webp",
        "photo.avif",
        "photo.jxl",
        "photo.qoi",
        "photo.heic",
        "oriented.heic",
        "grid.heic",
        "alpha.heic",
    ] {
        let bytes = fixture(name);
        let header = read_header(&bytes).expect(name);
        let decoded = decoded(&bytes);
        assert_eq!(header.format, decoded.format, "{name}");
        assert_eq!(
            (header.width, header.height),
            (decoded.image.width, decoded.image.height),
            "{name}"
        );
        assert_eq!(header.orientation, decoded.orientation, "{name}");
        if !header.has_alpha {
            assert!(!decoded.image.has_alpha(), "{name} has no alpha channel");
        }
    }
}

#[test]
fn jpeg_photo_with_exif() {
    let bytes = fixture("photo.jpg");
    let header = read_header(&bytes).expect("header");
    assert_eq!(header.format, Format::Jpeg);
    assert_eq!((header.width, header.height), (48, 32));
    assert!(!header.has_alpha);
    assert_eq!(header.orientation, 1);
    let decoded = decoded(&bytes);
    assert_eq!(decoded.format, Format::Jpeg);
    assert_halves(&decoded.image, LOSSY, false);
    assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
    assert_eq!(decoded.metadata.xmp, None);
    assert_eq!(decoded.metadata.icc, None);
}

#[test]
fn jpeg_orientation_is_reported_not_applied() {
    let decoded = decoded(&fixture("oriented.jpg"));
    assert_eq!(decoded.orientation, 6);
    assert_eq!(
        read_header(&fixture("oriented.jpg"))
            .expect("header")
            .orientation,
        6
    );
    // The pixels are as stored; the caller turns them.
    assert_halves(&decoded.image, LOSSY, false);
    let summary = metadata::parse_exif(decoded.metadata.exif.as_deref());
    assert_eq!(summary.orientation, 6);
    assert!(!summary.has_gps);
    // A quarter turn clockwise puts the red left half on top.
    let upright = orient::apply(decoded.image, decoded.orientation);
    assert_eq!((upright.width, upright.height), (32, 48));
    assert_near(&upright, 16, 6, RED, LOSSY);
    assert_near(&upright, 16, 42, BLUE, LOSSY);
}

#[test]
fn jpeg_without_metadata() {
    let decoded = decoded(&fixture("plain.jpg"));
    assert_eq!(decoded.orientation, 1);
    assert!(decoded.metadata.is_empty());
    assert_halves(&decoded.image, LOSSY, false);
}

#[test]
fn png_pixels_are_exact() {
    let decoded = decoded(&fixture("photo.png"));
    assert_eq!(decoded.format, Format::Png);
    assert!(decoded.metadata.is_empty());
    assert_halves(&decoded.image, 0, false);
    assert_eq!(pixel(&decoded.image, 0, 0), RED);
    assert_eq!(pixel(&decoded.image, 47, 31), BLUE);
}

#[test]
fn png_with_exif_chunk() {
    let decoded = decoded(&fixture("location.png"));
    assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
    assert_halves(&decoded.image, 0, false);
}

#[test]
fn png_with_alpha() {
    let bytes = fixture("alpha.png");
    assert!(read_header(&bytes).expect("header").has_alpha);
    let decoded = decoded(&bytes);
    assert_halves(&decoded.image, 0, true);
    assert!(decoded.image.has_alpha());
}

#[test]
fn lossy_webp() {
    let bytes = fixture("photo.webp");
    let header = read_header(&bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Webp, 48, 32)
    );
    assert!(!header.has_alpha);
    let decoded = decoded(&bytes);
    assert!(decoded.metadata.is_empty());
    assert_halves(&decoded.image, LOSSY, false);
}

#[test]
fn lossless_webp_with_alpha() {
    let bytes = fixture("alpha.webp");
    assert!(read_header(&bytes).expect("header").has_alpha);
    let decoded = decoded(&bytes);
    assert_halves(&decoded.image, 0, true);
}

#[test]
fn other_webp_photos_decode() {
    for name in ["photo-dawn.webp", "photo-desert.webp", "photo-dusk.webp"] {
        let bytes = fixture(name);
        let header = read_header(&bytes).expect(name);
        let decoded = decoded(&bytes);
        assert_eq!(
            (decoded.image.width, decoded.image.height),
            (header.width, header.height),
            "{name}"
        );
    }
}

#[test]
fn avif_photo() {
    let bytes = fixture("photo.avif");
    let header = read_header(&bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Avif, 48, 32)
    );
    let decoded = decoded(&bytes);
    assert_halves(&decoded.image, LOSSY, false);
    assert!(!decoded.image.has_alpha());
}

#[test]
fn jxl_photo() {
    let bytes = fixture("photo.jxl");
    let header = read_header(&bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Jxl, 48, 32)
    );
    assert_eq!(header.orientation, 1);
    let decoded = decoded(&bytes);
    assert_halves(&decoded.image, LOSSY, false);
    assert!(!decoded.image.has_alpha());
}

#[test]
fn qoi_pixels_are_exact() {
    let decoded = decoded(&fixture("photo.qoi"));
    assert_eq!(decoded.format, Format::Qoi);
    assert!(decoded.metadata.is_empty());
    assert_halves(&decoded.image, 0, false);
}

#[test]
fn heic_photo_with_exif() {
    let decoded = decoded(&fixture("photo.heic"));
    assert_eq!(decoded.format, Format::Heic);
    assert_eq!(decoded.orientation, 1);
    assert_halves(&decoded.image, LOSSY, false);
    assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
    assert_eq!(decoded.metadata.icc, None);
}

#[test]
fn heic_turns_upright_once_by_its_own_rotation() {
    let bytes = fixture("oriented.heic");
    let header = read_header(&bytes).expect("header");
    assert_eq!(
        (header.width, header.height, header.orientation),
        (32, 48, 1)
    );
    let decoded = decoded(&bytes);
    assert_eq!(decoded.orientation, 1);
    assert_eq!((decoded.image.width, decoded.image.height), (32, 48));
    assert_near(&decoded.image, 16, 4, RED, LOSSY);
    assert_near(&decoded.image, 16, 44, BLUE, LOSSY);
    // The EXIF tag says 6 like a phone's, but reading reports it upright.
    let summary = metadata::parse_exif(decoded.metadata.exif.as_deref());
    assert_eq!(summary.orientation, 1);
    assert_eq!(summary.date_taken.as_deref(), Some("2026:01:02 03:04:05"));
}

#[test]
fn heic_grid_joins_its_tiles_with_a_colour_profile() {
    let bytes = fixture("grid.heic");
    let decoded = decoded(&bytes);
    assert_eq!((decoded.image.width, decoded.image.height), (64, 96));
    assert_eq!(decoded.orientation, 1);
    // Stored as red, green / blue, white and turned a quarter clockwise.
    assert_near(&decoded.image, 16, 24, BLUE, LOSSY);
    assert_near(&decoded.image, 48, 24, RED, LOSSY);
    assert_near(&decoded.image, 16, 72, WHITE, LOSSY);
    assert_near(&decoded.image, 48, 72, GREEN, LOSSY);
    let icc = decoded.metadata.icc.expect("a Display P3 profile");
    assert_eq!(icc.len(), 480);
    assert_eq!(&icc[36..40], b"acsp");
    assert_eq!(&icc[12..20], b"mntrRGB ");
    assert_photo_exif(decoded.metadata.exif.as_deref(), 1, true);
}

#[test]
fn heic_with_alpha() {
    let decoded = decoded(&fixture("alpha.heic"));
    assert!(decoded.metadata.is_empty());
    assert_eq!(pixel(&decoded.image, 24, 4)[3], 0);
    assert_near(&decoded.image, 4, 28, RED, 64);
}

#[test]
fn gif_gives_its_first_frame() {
    let header = read_header(TRANSPARENT_GIF).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Gif, 1, 1)
    );
    assert!(header.has_alpha);
    let decoded = decoded(TRANSPARENT_GIF);
    assert_eq!((decoded.image.width, decoded.image.height), (1, 1));
    assert_eq!(pixel(&decoded.image, 0, 0)[3], 0);
    assert!(decoded.metadata.is_empty());
}

#[test]
fn bmp_rows_come_out_top_first() {
    let bytes = bmp(&[&[[255, 0, 0], [255, 0, 0]], &[[0, 0, 255], [0, 0, 255]]]);
    let header = read_header(&bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Bmp, 2, 2)
    );
    let decoded = decoded(&bytes);
    assert_eq!(pixel(&decoded.image, 0, 0), RED);
    assert_eq!(pixel(&decoded.image, 1, 0), RED);
    assert_eq!(pixel(&decoded.image, 0, 1), BLUE);
    assert_eq!(pixel(&decoded.image, 1, 1), BLUE);
}

#[test]
fn tiff_is_turned_upright_by_its_orientation_tag() {
    let bytes = tiff(2, 1, 6, &[[255, 0, 0], [0, 0, 255]]);
    let header = read_header(&bytes).expect("header");
    assert_eq!(header.format, Format::Tiff);
    assert_eq!((header.width, header.height, header.orientation), (1, 2, 1));
    let decoded = decoded(&bytes);
    assert_eq!(decoded.orientation, 1);
    assert_eq!((decoded.image.width, decoded.image.height), (1, 2));
    assert_eq!(pixel(&decoded.image, 0, 0), RED);
    assert_eq!(pixel(&decoded.image, 0, 1), BLUE);
}

#[test]
fn tiff_without_rotation() {
    let decoded = decoded(&tiff(2, 1, 1, &[[255, 0, 0], [0, 0, 255]]));
    assert_eq!((decoded.image.width, decoded.image.height), (2, 1));
    assert_eq!(pixel(&decoded.image, 0, 0), RED);
    assert_eq!(pixel(&decoded.image, 1, 0), BLUE);
}

#[test]
fn truncated_files_are_refused() {
    for name in ["malformed.jpg", "malformed.heic"] {
        let result = decode(&fixture(name), &Limits::default());
        assert!(
            matches!(result, Err(CodecError::Corrupt(_))),
            "{name} gave {result:?}"
        );
    }
    let photo = fixture("photo.png");
    let result = decode(&photo[..photo.len() / 2], &Limits::default());
    assert!(matches!(result, Err(CodecError::Corrupt(_))), "{result:?}");
}

/// A JPEG of `side` by `side` pixels, at quality 80.
fn jpeg_of(pixels: &[u8], side: u16, color: jpeg_encoder::ColorType, progressive: bool) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut bytes, 80);
    encoder.set_progressive(progressive);
    encoder.encode(pixels, side, side, color).expect("encodes");
    bytes
}

/// A JPEG of noise, so its image data is long and a part of it can be left out.
fn noisy_jpeg(progressive: bool) -> Vec<u8> {
    let mut seed = 7_u32;
    let pixels: Vec<u8> = (0..256 * 256)
        .flat_map(|_| {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            let [_, red, green, blue] = seed.to_be_bytes();
            [red, green, blue, 255]
        })
        .collect();
    jpeg_of(&pixels, 256, jpeg_encoder::ColorType::Rgba, progressive)
}

#[test]
fn a_cut_off_jpeg_is_refused_and_one_without_its_end_marker_opens() {
    for progressive in [false, true] {
        let bytes = noisy_jpeg(progressive);
        for length in [bytes.len() / 3, bytes.len() - 100] {
            let cut = decode(&bytes[..length], &Limits::default());
            assert!(
                matches!(&cut, Err(CodecError::Corrupt(message)) if message.contains("cut off")),
                "progressive {progressive}, {length} of {} bytes: {cut:?}",
                bytes.len()
            );
        }
        let whole = decoded(&bytes);
        let open = decoded(&bytes[..bytes.len() - 2]);
        assert_eq!((open.image.width, open.image.height), (256, 256));
        assert!(
            open.image.pixels == whole.image.pixels,
            "progressive {progressive}: the pixels differ without the end marker"
        );
    }
}

#[test]
fn greyscale_jpeg_decodes_to_grey_pixels() {
    let bytes = jpeg_of(&[128; 32 * 32], 32, jpeg_encoder::ColorType::Luma, false);
    let decoded = decoded(&bytes);
    assert_eq!((decoded.image.width, decoded.image.height), (32, 32));
    assert_near(&decoded.image, 16, 16, [128, 128, 128, 255], 2);
}

/// Four colours, one in each quarter, so rows read at the wrong step show up.
#[test]
fn cmyk_and_ycck_jpegs_decode_to_rgb() {
    for name in ["cmyk.jpg", "ycck.jpg"] {
        let decoded = decoded(&fixture(name));
        assert_eq!(
            (decoded.image.width, decoded.image.height),
            (60, 44),
            "{name}"
        );
        for (x, y, expected) in [
            (12, 10, [0, 255, 255, 255]),
            (48, 10, [255, 0, 255, 255]),
            (12, 34, [255, 255, 0, 255]),
            (48, 34, [0, 0, 128, 255]),
            (58, 42, [0, 0, 128, 255]),
        ] {
            assert_near(&decoded.image, x, y, expected, 6);
        }
    }
}

#[test]
fn animated_webp_gives_its_first_frame_on_the_canvas() {
    let decoded = decoded(&fixture("animated.webp"));
    assert_eq!((decoded.image.width, decoded.image.height), (64, 48));
    assert_eq!(pixel(&decoded.image, 4, 4)[3], 0);
    assert_near(&decoded.image, 22, 32, RED, LOSSY);
    assert_near(&decoded.image, 58, 32, BLUE, LOSSY);
}

/// rav1d 1.1.0 aborted the process here: a frame that fails to decode, with one frame context.
/// `tiny.avif` and the bit to flip are avif-decode's own reproducer.
#[test]
fn a_damaged_avif_frame_is_refused_without_ending_the_process() {
    let mut bytes = fixture("tiny.avif");
    assert_eq!(decoded(&bytes).image.width, 16);
    bytes[280] ^= 0x01;
    let result = decode(&bytes, &Limits::default());
    assert!(matches!(result, Err(CodecError::Corrupt(_))), "{result:?}");
}

#[test]
fn unknown_bytes_are_refused() {
    let result = decode(b"definitely not an image", &Limits::default());
    assert!(matches!(result, Err(CodecError::Corrupt(_))), "{result:?}");
}

#[test]
fn limits_are_checked_before_decoding() {
    let bytes = fixture("photo.jpg");
    let defaults = Limits::default();
    for limits in [
        Limits {
            max_bytes: 100,
            ..defaults
        },
        Limits {
            max_pixels: 48 * 32 - 1,
            ..defaults
        },
        Limits {
            max_dimension: 47,
            ..defaults
        },
    ] {
        let result = decode(&bytes, &limits);
        assert!(matches!(result, Err(CodecError::TooLarge(_))), "{result:?}");
    }
    let exact = Limits {
        max_bytes: u64::try_from(bytes.len()).expect("small file"),
        max_pixels: 48 * 32,
        max_dimension: 48,
    };
    assert!(decode(&bytes, &exact).is_ok());
}

#[test]
fn a_huge_declared_size_is_refused_without_allocating() {
    // A PNG header claiming 100,000 × 100,000 pixels, with no image data.
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&100_000u32.to_be_bytes());
    ihdr.extend_from_slice(&100_000u32.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    let mut chunk = b"IHDR".to_vec();
    chunk.extend_from_slice(&ihdr);
    let crc = crc32fast::hash(&chunk);
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(&chunk);
    bytes.extend_from_slice(&crc.to_be_bytes());
    let header = read_header(&bytes).expect("the header alone is readable");
    assert_eq!((header.width, header.height), (100_000, 100_000));
    let result = decode(&bytes, &Limits::default());
    assert!(matches!(result, Err(CodecError::TooLarge(_))), "{result:?}");
}
