//! Untrusted input never panics: random bytes, truncated fixtures and corrupted fixtures go
//! through every entry point, which must return a result. Lossless encoders round-trip random
//! pixels exactly.

mod common;

use std::sync::LazyLock;

use common::fixture;
use hexlode_codecs::metadata::{self, parse_exif};
use hexlode_codecs::{
    EncodeOptions, Format, Image, Limits, Metadata, MetadataFields, StripKeep, StripMode, decode,
    encode, orient, read_header, sniff,
};
use proptest::prelude::*;

/// Small limits, so a corrupted header cannot make a test allocate much.
const LIMITS: Limits = Limits {
    max_bytes: 4 * 1024 * 1024,
    max_pixels: 1024 * 1024,
    max_dimension: 4096,
};

const FIXTURES: [&str; 20] = [
    "alpha.heic",
    "alpha.png",
    "alpha.webp",
    "grid.heic",
    "location.png",
    "malformed.heic",
    "malformed.jpg",
    "oriented.heic",
    "oriented.jpg",
    "photo.avif",
    "photo-dawn.webp",
    "photo-desert.webp",
    "photo-dusk.webp",
    "photo.heic",
    "photo.jpg",
    "photo.jxl",
    "photo.png",
    "photo.qoi",
    "photo.webp",
    "plain.jpg",
];

static FILES: LazyLock<Vec<Vec<u8>>> =
    LazyLock::new(|| FIXTURES.iter().map(|name| fixture(name)).collect());

/// The start of each format, so random tails reach past the signature checks.
const PREFIXES: [&[u8]; 12] = [
    b"\xff\xd8\xff\xe1\x00\x10Exif\0\0II*\0",
    b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR",
    b"RIFF\0\0\0\0WEBPVP8X",
    b"RIFF\0\0\0\0WEBPVP8L",
    b"\0\0\0\x1cftypavif\0\0\0\0avifmif1",
    b"\0\0\0\x18ftypheic\0\0\0\0mif1",
    b"\xff\x0a",
    b"\0\0\0\x0cJXL \r\n\x87\n",
    b"qoif",
    b"GIF89a",
    b"BM\0\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0",
    b"II*\0\x08\0\0\0",
];

/// Runs every entry point that reads a file. Only panics fail; errors are expected.
fn exercise(bytes: &[u8]) {
    let format = sniff(bytes);
    let header = read_header(bytes);
    if let Ok(header) = &header {
        assert_eq!(Some(header.format), format);
        assert!(header.width > 0 && header.height > 0);
        assert!((1..=8).contains(&header.orientation));
    }
    if let Ok(decoded) = decode(bytes, &LIMITS) {
        let image = &decoded.image;
        assert!(image.width <= LIMITS.max_dimension && image.height <= LIMITS.max_dimension);
        assert_eq!(
            Image::expected_len(image.width, image.height),
            Some(image.pixels.len())
        );
        assert!((1..=8).contains(&decoded.orientation));
    }
    if let Ok(read) = metadata::read(bytes) {
        let summary = parse_exif(read.exif.as_deref());
        assert!((1..=8).contains(&summary.orientation));
        for mode in [StripMode::All, StripMode::Location, StripMode::Copyright] {
            let _ = metadata::stripped(
                &read,
                &StripKeep {
                    mode,
                    keep_colour_profile: true,
                },
            );
        }
    }
    let _ = metadata::strip(bytes, &StripKeep::default());
    let _ = metadata::set(
        bytes,
        &MetadataFields {
            artist: "Ada".into(),
            copyright: "(c) Ada".into(),
        },
    );
    let _ = metadata::write(bytes, &Metadata::default());
}

fn random_image() -> impl Strategy<Value = Image> {
    (1u32..=24, 1u32..=24).prop_flat_map(|(width, height)| {
        prop::collection::vec(any::<u8>(), (width * height * 4) as usize).prop_map(move |pixels| {
            Image {
                width,
                height,
                pixels,
            }
        })
    })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    #[test]
    fn random_bytes(bytes in prop::collection::vec(any::<u8>(), 0..4096)) {
        exercise(&bytes);
    }

    #[test]
    fn random_tails_after_a_signature(
        prefix in 0..PREFIXES.len(),
        tail in prop::collection::vec(any::<u8>(), 0..2048),
    ) {
        exercise(&[PREFIXES[prefix], &tail].concat());
    }

    #[test]
    fn truncated_fixtures(file in 0..FIXTURES.len(), cut in any::<prop::sample::Index>()) {
        let bytes = &FILES[file];
        exercise(&bytes[..cut.index(bytes.len())]);
    }

    #[test]
    fn corrupted_fixtures(
        file in 0..FIXTURES.len(),
        changes in prop::collection::vec((any::<prop::sample::Index>(), any::<u8>()), 1..16),
    ) {
        let mut bytes = FILES[file].clone();
        let len = bytes.len();
        for (at, value) in changes {
            bytes[at.index(len)] = value;
        }
        exercise(&bytes);
    }

    #[test]
    fn exif_blocks_with_random_contents(
        little_endian in any::<bool>(),
        tail in prop::collection::vec(any::<u8>(), 0..512),
        orientation in any::<u16>(),
    ) {
        let start: &[u8] = if little_endian { b"II*\0\x08\0\0\0" } else { b"MM\0*\0\0\0\x08" };
        let block = [start, &tail].concat();
        let summary = parse_exif(Some(&block));
        prop_assert!((1..=8).contains(&summary.orientation));
        let _ = metadata::set_exif_orientation(&block, orientation);
        let _ = metadata::with_fields(
            &Metadata { exif: Some(block), ..Metadata::default() },
            &MetadataFields { artist: "Ada".into(), copyright: String::new() },
        );
    }

    #[test]
    fn orientation_keeps_every_pixel(image in random_image(), orientation in 0u16..=10) {
        let turned = orient::apply(image.clone(), orientation);
        let mut before = image.pixels.chunks_exact(4).map(<[u8]>::to_vec).collect::<Vec<_>>();
        let mut after = turned.pixels.chunks_exact(4).map(<[u8]>::to_vec).collect::<Vec<_>>();
        before.sort();
        after.sort();
        prop_assert_eq!(before, after);
        if (5..=8).contains(&orientation) {
            prop_assert_eq!((turned.width, turned.height), (image.height, image.width));
        } else {
            prop_assert_eq!((turned.width, turned.height), (image.width, image.height));
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    #[test]
    fn lossless_encoders_round_trip_random_pixels(image in random_image()) {
        for (format, lossless) in [
            (Format::Png, false),
            (Format::Qoi, false),
            (Format::Webp, true),
            (Format::Jxl, true),
        ] {
            let options = EncodeOptions { lossless, ..EncodeOptions::new(format) };
            let bytes = encode(&image, &options).expect("encodes");
            let decoded = decode(&bytes, &LIMITS).expect("decodes");
            prop_assert_eq!(decoded.format, format);
            prop_assert_eq!(&decoded.image, &image, "{}", format);
        }
    }

    #[test]
    fn lossy_encoders_keep_the_size(image in random_image()) {
        for format in [Format::Jpeg, Format::Webp, Format::Avif, Format::Jxl] {
            let bytes = encode(&image, &EncodeOptions::new(format)).expect("encodes");
            let decoded = decode(&bytes, &LIMITS).expect("decodes");
            prop_assert_eq!(
                (decoded.image.width, decoded.image.height),
                (image.width, image.height)
            );
        }
    }
}
