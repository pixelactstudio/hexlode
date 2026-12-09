//! Fixtures and pixel checks shared by the integration tests. Each test file uses some of them.
#![allow(dead_code)]

use hexlode_codecs::{Image, Limits, decode};

pub const RED: [u8; 4] = [255, 0, 0, 255];
pub const GREEN: [u8; 4] = [0, 255, 0, 255];
pub const BLUE: [u8; 4] = [0, 0, 255, 255];
pub const WHITE: [u8; 4] = [255, 255, 255, 255];

/// The bytes of a file in `tests/fixtures`, made by `scripts/generate-fixtures.mjs`.
pub fn fixture(name: &str) -> Vec<u8> {
    let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&path).unwrap_or_else(|error| panic!("cannot read {path}: {error}"))
}

/// The RGBA pixel at `x`, `y`.
pub fn pixel(image: &Image, x: u32, y: u32) -> [u8; 4] {
    assert!(
        x < image.width && y < image.height,
        "({x}, {y}) is outside the image"
    );
    let at = (y as usize * image.width as usize + x as usize) * 4;
    let mut value = [0; 4];
    value.copy_from_slice(&image.pixels[at..at + 4]);
    value
}

/// Whether every channel of `actual` is within `tolerance` of `expected`.
pub fn near(actual: [u8; 4], expected: [u8; 4], tolerance: u8) -> bool {
    actual
        .iter()
        .zip(expected)
        .all(|(&a, e)| a.abs_diff(e) <= tolerance)
}

/// Asserts the pixel at `x`, `y` is within `tolerance` of `expected`.
pub fn assert_near(image: &Image, x: u32, y: u32, expected: [u8; 4], tolerance: u8) {
    let actual = pixel(image, x, y);
    assert!(
        near(actual, expected, tolerance),
        "pixel ({x}, {y}) is {actual:?}, expected about {expected:?}"
    );
}

/// The 48 × 32 picture of the fixtures: red on the left half, blue on the right, and with
/// `alpha` a transparent top half.
pub fn halves(alpha: bool) -> Image {
    let (width, height) = (48u32, 32u32);
    let mut pixels = Vec::with_capacity(width as usize * height as usize * 4);
    for y in 0..height {
        for x in 0..width {
            let mut colour = if x < width / 2 { RED } else { BLUE };
            if alpha && y < height / 2 {
                colour[3] = 0;
            }
            pixels.extend_from_slice(&colour);
        }
    }
    Image {
        width,
        height,
        pixels,
    }
}

/// Checks a decoded 48 × 32 halves picture: red on the left, blue on the right, sampled away
/// from the edge between them, and with `alpha` a transparent top half.
pub fn assert_halves(image: &Image, tolerance: u8, alpha: bool) {
    assert_eq!((image.width, image.height), (48, 32));
    assert_near(image, 6, 24, RED, tolerance);
    assert_near(image, 42, 24, BLUE, tolerance);
    if alpha {
        assert!(
            pixel(image, 6, 4)[3] <= tolerance,
            "the top left should be transparent"
        );
        assert!(
            pixel(image, 42, 4)[3] <= tolerance,
            "the top right should be transparent"
        );
    } else {
        assert_near(image, 6, 4, RED, tolerance);
        assert_near(image, 42, 4, BLUE, tolerance);
    }
}

/// Decodes with the default limits, failing the test on an error.
pub fn decoded(bytes: &[u8]) -> hexlode_codecs::Decoded {
    decode(bytes, &Limits::default()).expect("the file decodes")
}

/// The EXIF block of `photo.jpg`: make, artist, copyright, date and a GPS location.
pub fn photo_exif() -> Vec<u8> {
    hexlode_codecs::metadata::read(&fixture("photo.jpg"))
        .expect("photo.jpg has readable metadata")
        .exif
        .expect("photo.jpg has EXIF")
}

/// Asserts `exif` holds what the fixture generator writes, with the given orientation and
/// whether its location is still there.
pub fn assert_photo_exif(exif: Option<&[u8]>, orientation: u16, location: bool) {
    let summary = hexlode_codecs::metadata::parse_exif(exif);
    assert_eq!(summary.orientation, orientation);
    assert_eq!(summary.make.as_deref(), Some("Hexlode Test"));
    assert_eq!(summary.artist.as_deref(), Some("Ada Example"));
    assert_eq!(summary.copyright.as_deref(), Some("(c) 2026 Ada Example"));
    assert_eq!(summary.date_taken.as_deref(), Some("2026:01:02 03:04:05"));
    assert_eq!(summary.has_gps, location);
    match summary.location {
        Some(found) => {
            assert!(location, "the location should be gone");
            assert!((found.latitude - 51.5).abs() < 1e-9);
            assert!((found.longitude + 7.0 / 60.0).abs() < 1e-9);
        }
        None => assert!(!location, "the location is missing"),
    }
}

/// The RIFF chunks of a WebP file, as kind and data.
pub fn webp_chunks(bytes: &[u8]) -> Vec<([u8; 4], Vec<u8>)> {
    let mut found = Vec::new();
    let mut offset = 12;
    while offset + 8 <= bytes.len() {
        let kind: [u8; 4] = bytes[offset..offset + 4].try_into().expect("four bytes");
        let length = u32::from_le_bytes(
            bytes[offset + 4..offset + 8]
                .try_into()
                .expect("four bytes"),
        ) as usize;
        let end = (offset + 8 + length).min(bytes.len());
        found.push((kind, bytes[offset + 8..end].to_vec()));
        offset += 8 + length + length % 2;
    }
    found
}

/// A RIFF WebP file made of `chunks`.
pub fn riff(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
    let mut body = b"WEBP".to_vec();
    for (kind, data) in chunks {
        body.extend_from_slice(*kind);
        body.extend_from_slice(
            &u32::try_from(data.len())
                .expect("small chunk")
                .to_le_bytes(),
        );
        body.extend_from_slice(data);
        if data.len() % 2 == 1 {
            body.push(0);
        }
    }
    let mut file = b"RIFF".to_vec();
    file.extend_from_slice(&u32::try_from(body.len()).expect("small file").to_le_bytes());
    file.extend_from_slice(&body);
    file
}

fn u24(value: u32) -> [u8; 3] {
    let bytes = value.to_le_bytes();
    [bytes[0], bytes[1], bytes[2]]
}

/// A two-frame animated WebP of `photo.webp`, with `exif` when given.
pub fn animated_webp(exif: Option<&[u8]>) -> Vec<u8> {
    let photo = fixture("photo.webp");
    let chunks = webp_chunks(&photo);
    let vp8 = &chunks
        .iter()
        .find(|(kind, _)| kind == b"VP8 ")
        .expect("photo.webp is a simple lossy WebP")
        .1;
    let mut frame = Vec::new();
    for value in [0, 0, 47, 31, 100] {
        frame.extend_from_slice(&u24(value));
    }
    frame.push(0);
    frame.extend_from_slice(&riff(&[(b"VP8 ", vp8.as_slice())])[12..]);
    let flags: u8 = if exif.is_some() { 0x02 | 0x08 } else { 0x02 };
    let mut vp8x = vec![flags, 0, 0, 0];
    vp8x.extend_from_slice(&u24(47));
    vp8x.extend_from_slice(&u24(31));
    let anim = [0u8; 6];
    let mut chunks: Vec<(&[u8; 4], &[u8])> = vec![
        (b"VP8X", vp8x.as_slice()),
        (b"ANIM", anim.as_slice()),
        (b"ANMF", frame.as_slice()),
        (b"ANMF", frame.as_slice()),
    ];
    if let Some(exif) = exif {
        chunks.push((b"EXIF", exif));
    }
    riff(&chunks)
}

/// A 1 × 1 GIF whose only pixel is transparent.
pub const TRANSPARENT_GIF: &[u8] = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00\
!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";

/// An uncompressed 24-bit BMP, stored bottom-up, with `rows` given from the top.
pub fn bmp(rows: &[&[[u8; 3]]]) -> Vec<u8> {
    let height = rows.len();
    let width = rows.first().copied().unwrap_or_default().len();
    let stride = (width * 3).div_ceil(4) * 4;
    let data_len = stride * height;
    let size = |value: usize| u32::try_from(value).expect("small image").to_le_bytes();
    let mut file = b"BM".to_vec();
    file.extend_from_slice(&size(54 + data_len));
    file.extend_from_slice(&[0, 0, 0, 0]);
    file.extend_from_slice(&size(54));
    file.extend_from_slice(&size(40));
    file.extend_from_slice(&size(width));
    file.extend_from_slice(&size(height));
    file.extend_from_slice(&1u16.to_le_bytes());
    file.extend_from_slice(&24u16.to_le_bytes());
    file.extend_from_slice(&size(0));
    file.extend_from_slice(&size(data_len));
    file.extend_from_slice(&size(2835));
    file.extend_from_slice(&size(2835));
    file.extend_from_slice(&size(0));
    file.extend_from_slice(&size(0));
    for row in rows.iter().rev() {
        let start = file.len();
        for [r, g, b] in *row {
            file.extend_from_slice(&[*b, *g, *r]);
        }
        file.resize(start + stride, 0);
    }
    file
}

fn tiff_entry(file: &mut Vec<u8>, tag: u16, kind: u16, count: u32, value: [u8; 4]) {
    file.extend_from_slice(&tag.to_le_bytes());
    file.extend_from_slice(&kind.to_le_bytes());
    file.extend_from_slice(&count.to_le_bytes());
    file.extend_from_slice(&value);
}

fn short(value: u16) -> [u8; 4] {
    let [low, high] = value.to_le_bytes();
    [low, high, 0, 0]
}

/// An uncompressed little-endian RGB TIFF with an orientation tag, `pixels` given row by row.
pub fn tiff(width: u16, height: u16, orientation: u16, pixels: &[[u8; 3]]) -> Vec<u8> {
    const SHORT: u16 = 3;
    const LONG: u16 = 4;
    const ENTRIES: u16 = 11;
    let bits_at = 8 + 2 + u32::from(ENTRIES) * 12 + 4;
    let data_at = bits_at + 6;
    let data_len = u32::try_from(pixels.len() * 3).expect("small image");
    let mut file = b"II*\0".to_vec();
    file.extend_from_slice(&8u32.to_le_bytes());
    file.extend_from_slice(&ENTRIES.to_le_bytes());
    tiff_entry(&mut file, 256, SHORT, 1, short(width));
    tiff_entry(&mut file, 257, SHORT, 1, short(height));
    tiff_entry(&mut file, 258, SHORT, 3, bits_at.to_le_bytes());
    tiff_entry(&mut file, 259, SHORT, 1, short(1));
    tiff_entry(&mut file, 262, SHORT, 1, short(2));
    tiff_entry(&mut file, 273, LONG, 1, data_at.to_le_bytes());
    tiff_entry(&mut file, 274, SHORT, 1, short(orientation));
    tiff_entry(&mut file, 277, SHORT, 1, short(3));
    tiff_entry(&mut file, 278, SHORT, 1, short(height));
    tiff_entry(&mut file, 279, LONG, 1, data_len.to_le_bytes());
    tiff_entry(&mut file, 284, SHORT, 1, short(1));
    file.extend_from_slice(&0u32.to_le_bytes());
    for _ in 0..3 {
        file.extend_from_slice(&8u16.to_le_bytes());
    }
    for rgb in pixels {
        file.extend_from_slice(rgb);
    }
    file
}
