//! Reading, stripping and setting metadata in place, then reading the result back.

mod common;

use common::{
    TRANSPARENT_GIF, animated_webp, assert_photo_exif, bmp, decoded, fixture, photo_exif, riff,
    tiff, webp_chunks,
};
use hexlode_codecs::metadata::{self, MAX_FIELD_LENGTH, parse_exif, set_exif_orientation};
use hexlode_codecs::{
    CodecError, Format, Metadata, MetadataFields, MetadataPart, StripKeep, StripMode, read_header,
};

const XMP: &[u8] = b"<x:xmpmeta><rdf:Description exif:GPSLatitude=\"51,30N\"><dc:rights>(c) Ada</dc:rights></rdf:Description></x:xmpmeta>";

fn keep(mode: StripMode) -> StripKeep {
    StripKeep {
        mode,
        keep_colour_profile: true,
    }
}

fn fields(artist: &str, copyright: &str) -> MetadataFields {
    MetadataFields {
        artist: artist.into(),
        copyright: copyright.into(),
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

/// Everything from the JPEG start-of-scan marker on: the compressed image data.
fn jpeg_scan(bytes: &[u8]) -> &[u8] {
    let start = bytes
        .windows(2)
        .skip(2)
        .position(|pair| pair == [0xff, 0xda])
        .expect("a scan");
    &bytes[start + 2..]
}

#[test]
fn files_without_metadata_read_empty() {
    for name in [
        "plain.jpg",
        "photo.png",
        "photo.webp",
        "alpha.webp",
        "photo.jxl",
        "photo.avif",
        "photo.qoi",
    ] {
        assert_eq!(
            metadata::read(&fixture(name)),
            Ok(Metadata::default()),
            "{name}"
        );
    }
    assert_eq!(metadata::read(TRANSPARENT_GIF), Ok(Metadata::default()));
    assert_eq!(
        metadata::read(&bmp(&[&[[0, 0, 0]]])),
        Ok(Metadata::default())
    );
    assert_eq!(
        metadata::read(&tiff(1, 1, 1, &[[0, 0, 0]])),
        Ok(Metadata::default())
    );
}

#[test]
fn reading_unknown_bytes_fails() {
    assert!(matches!(
        metadata::read(b"hello"),
        Err(CodecError::Corrupt(_))
    ));
}

#[test]
fn jpeg_location_strip_keeps_the_compressed_image() {
    let source = fixture("photo.jpg");
    let stripped = metadata::strip(&source, &keep(StripMode::Location)).expect("strips");
    assert_eq!(jpeg_scan(&stripped), jpeg_scan(&source));
    let read = metadata::read(&stripped).expect("reads");
    assert_photo_exif(read.exif.as_deref(), 1, false);
    assert_eq!(decoded(&stripped).image, decoded(&source).image);
}

#[test]
fn strip_all_removes_everything() {
    for name in ["photo.jpg", "location.png", "photo.heic"] {
        let stripped = metadata::strip(&fixture(name), &keep(StripMode::All)).expect(name);
        assert_eq!(metadata::read(&stripped), Ok(Metadata::default()), "{name}");
    }
}

#[test]
fn strip_all_keeps_a_turned_orientation() {
    let stripped =
        metadata::strip(&fixture("oriented.jpg"), &keep(StripMode::All)).expect("strips");
    let summary = parse_exif(metadata::read(&stripped).expect("reads").exif.as_deref());
    assert_eq!(summary.orientation, 6);
    assert_eq!(summary.make, None);
    assert_eq!(summary.artist, None);
    assert_eq!(summary.date_taken, None);
    assert_eq!(read_header(&stripped).expect("header").orientation, 6);
}

#[test]
fn strip_copyright_keeps_only_the_copyright() {
    let stripped =
        metadata::strip(&fixture("photo.jpg"), &keep(StripMode::Copyright)).expect("strips");
    let summary = parse_exif(metadata::read(&stripped).expect("reads").exif.as_deref());
    assert_eq!(summary.copyright.as_deref(), Some("(c) 2026 Ada Example"));
    assert_eq!(summary.artist, None);
    assert_eq!(summary.make, None);
    assert!(!summary.has_gps);
}

#[test]
fn the_colour_profile_goes_only_when_asked() {
    let source = fixture("grid.heic");
    let icc = metadata::read(&source)
        .expect("reads")
        .icc
        .expect("a profile");
    let kept = metadata::stripped(
        &metadata::read(&source).expect("reads"),
        &keep(StripMode::All),
    );
    assert_eq!(
        kept,
        Metadata {
            icc: Some(icc),
            ..Metadata::default()
        }
    );
    let removed = metadata::stripped(
        &metadata::read(&source).expect("reads"),
        &StripKeep {
            mode: StripMode::All,
            keep_colour_profile: false,
        },
    );
    assert_eq!(removed, Metadata::default());
}

#[test]
fn xmp_location_is_removed_and_the_rest_kept() {
    let xmp = b"<rdf:Description exif:GPSLatitude=\"51,30N\" exif:GPSLongitude=\"0,7W\" dc:format=\"image/jpeg\"><photoshop:City>London</photoshop:City><dc:rights>(c) Ada</dc:rights></rdf:Description>";
    let source = Metadata {
        xmp: Some(xmp.to_vec()),
        ..Metadata::default()
    };
    let location = metadata::stripped(&source, &keep(StripMode::Location))
        .xmp
        .expect("XMP remains");
    assert!(!contains(&location, b"GPS"));
    assert!(!contains(&location, b"London"));
    assert!(contains(&location, b"dc:format=\"image/jpeg\""));
    assert!(contains(&location, b"<dc:rights>(c) Ada</dc:rights>"));
    let copyright = metadata::stripped(&source, &keep(StripMode::Copyright))
        .xmp
        .expect("the rights remain");
    assert!(contains(&copyright, b"<dc:rights>(c) Ada</dc:rights>"));
    assert!(!contains(&copyright, b"image/jpeg"));
}

#[test]
fn metadata_is_added_to_png_webp_and_jxl() {
    let exif = photo_exif();
    let icc: Vec<u8> = (0..300u16).map(|index| (index % 251) as u8).collect();
    let xmp = b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><dc:rights>(c) Ada</dc:rights></x:xmpmeta>";
    for (name, format) in [
        ("photo.png", Format::Png),
        ("photo.webp", Format::Webp),
        ("alpha.webp", Format::Webp),
        ("photo.jxl", Format::Jxl),
    ] {
        let source = fixture(name);
        let with_icc = format != Format::Jxl;
        let wanted = Metadata {
            exif: Some(exif.clone()),
            xmp: Some(xmp.to_vec()),
            icc: with_icc.then(|| icc.clone()),
        };
        let written = metadata::write(&source, &wanted).expect(name);
        assert_eq!(written.dropped, Vec::new(), "{name}");
        let read = metadata::read(&written.bytes).expect(name);
        assert_photo_exif(read.exif.as_deref(), 1, true);
        assert_eq!(read, wanted, "{name}");
        let header = read_header(&written.bytes).expect(name);
        assert_eq!(
            (header.format, header.width, header.height),
            (format, 48, 32),
            "{name}"
        );
        assert_eq!(
            decoded(&written.bytes).image,
            decoded(&source).image,
            "{name}"
        );
    }
}

#[test]
fn jxl_reports_a_dropped_colour_profile() {
    let written = metadata::write(
        &fixture("photo.jxl"),
        &Metadata {
            icc: Some(vec![1, 2, 3]),
            ..Metadata::default()
        },
    )
    .expect("writes");
    assert_eq!(written.dropped, vec![MetadataPart::Icc]);
}

#[test]
fn animated_webp_keeps_its_frames() {
    let exif = photo_exif();
    let animated = animated_webp(Some(&exif));
    let frames: Vec<_> = webp_chunks(&animated)
        .into_iter()
        .filter(|(kind, _)| kind == b"ANMF")
        .collect();
    let stripped = metadata::write(&animated, &Metadata::default()).expect("writes");
    assert_eq!(metadata::read(&stripped.bytes), Ok(Metadata::default()));
    let chunks = webp_chunks(&stripped.bytes);
    let kinds: Vec<&[u8; 4]> = chunks.iter().map(|(kind, _)| kind).collect();
    assert_eq!(kinds, [b"VP8X", b"ANIM", b"ANMF", b"ANMF"]);
    assert_eq!(chunks[0].1[0], 0x02);
    let kept: Vec<_> = chunks
        .iter()
        .filter(|(kind, _)| kind == b"ANMF")
        .cloned()
        .collect();
    assert_eq!(kept, frames);
    let header = read_header(&stripped.bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Webp, 48, 32)
    );
    let tagged = metadata::write(
        &stripped.bytes,
        &Metadata {
            exif: Some(exif),
            ..Metadata::default()
        },
    )
    .expect("writes");
    assert_photo_exif(
        metadata::read(&tagged.bytes)
            .expect("reads")
            .exif
            .as_deref(),
        1,
        true,
    );
    assert_eq!(webp_chunks(&tagged.bytes)[0].1[0], 0x02 | 0x08);
}

#[test]
fn avif_and_qoi_report_what_they_cannot_hold() {
    let exif = photo_exif();
    let avif = metadata::write(
        &fixture("photo.avif"),
        &Metadata {
            exif: Some(exif.clone()),
            ..Metadata::default()
        },
    )
    .expect("writes");
    assert_eq!(avif.dropped, vec![MetadataPart::Exif]);
    let qoi_source = fixture("photo.qoi");
    let qoi = metadata::write(
        &qoi_source,
        &Metadata {
            exif: Some(exif),
            xmp: Some(b"<x/>".to_vec()),
            icc: None,
        },
    )
    .expect("writes");
    assert_eq!(qoi.dropped, vec![MetadataPart::Exif, MetadataPart::Xmp]);
    assert_eq!(qoi.bytes, qoi_source);
}

#[test]
fn gif_bmp_and_tiff_metadata_cannot_be_edited() {
    for (bytes, format) in [
        (TRANSPARENT_GIF.to_vec(), Format::Gif),
        (bmp(&[&[[0, 0, 0]]]), Format::Bmp),
        (tiff(1, 1, 1, &[[0, 0, 0]]), Format::Tiff),
    ] {
        assert_eq!(
            metadata::write(&bytes, &Metadata::default()),
            Err(CodecError::Unsupported {
                format,
                operation: "editing metadata"
            })
        );
    }
}

#[test]
fn heic_location_strip_happens_in_place() {
    let source = fixture("photo.heic");
    let stripped = metadata::stripped(
        &metadata::read(&source).expect("reads"),
        &keep(StripMode::Location),
    );
    let written = metadata::write(&source, &stripped).expect("writes");
    assert_eq!(written.dropped, Vec::new());
    assert_eq!(written.bytes.len(), source.len());
    assert_photo_exif(
        metadata::read(&written.bytes)
            .expect("reads")
            .exif
            .as_deref(),
        1,
        false,
    );
    let header = read_header(&written.bytes).expect("header");
    assert_eq!(
        (header.format, header.width, header.height),
        (Format::Heic, 48, 32)
    );
    assert_eq!(decoded(&written.bytes).image, decoded(&source).image);
    let bare = metadata::write(&source, &Metadata::default()).expect("writes");
    assert_eq!(metadata::read(&bare.bytes), Ok(Metadata::default()));
    assert_eq!(bare.bytes.len(), source.len());
}

#[test]
fn heic_keeps_its_own_colour_profile() {
    let source = fixture("grid.heic");
    let icc = metadata::read(&source).expect("reads").icc;
    let only_icc = Metadata {
        icc,
        ..Metadata::default()
    };
    let kept = metadata::write(&source, &only_icc).expect("writes");
    assert_eq!(kept.dropped, Vec::new());
    assert_eq!(metadata::read(&kept.bytes), Ok(only_icc));
}

#[test]
fn heic_cannot_add_metadata_it_has_no_room_for() {
    let written = metadata::write(
        &fixture("alpha.heic"),
        &Metadata {
            exif: Some(photo_exif()),
            xmp: None,
            icc: Some(vec![1, 2, 3]),
        },
    )
    .expect("writes");
    assert_eq!(written.dropped, vec![MetadataPart::Icc, MetadataPart::Exif]);
}

#[test]
fn set_changes_artist_and_copyright() {
    for name in ["photo.jpg", "location.png", "photo.heic"] {
        let source = fixture(name);
        let updated = metadata::set(&source, &fields("Ada", "")).expect(name);
        let summary = parse_exif(metadata::read(&updated).expect(name).exif.as_deref());
        assert_eq!(summary.artist.as_deref(), Some("Ada"), "{name}");
        assert_eq!(
            summary.copyright.as_deref(),
            Some("(c) 2026 Ada Example"),
            "{name}"
        );
        assert_eq!(summary.make.as_deref(), Some("Hexlode Test"), "{name}");
        assert!(summary.has_gps, "{name}");
        assert_eq!(decoded(&updated).image, decoded(&source).image, "{name}");
    }
}

#[test]
fn set_creates_exif_when_there_is_none() {
    for name in ["plain.jpg", "photo.png", "photo.webp", "photo.jxl"] {
        let updated = metadata::set(&fixture(name), &fields("  Grace Hopper ", "(c) 2026 Grace"))
            .expect(name);
        let summary = parse_exif(metadata::read(&updated).expect(name).exif.as_deref());
        assert_eq!(summary.artist.as_deref(), Some("Grace Hopper"), "{name}");
        assert_eq!(
            summary.copyright.as_deref(),
            Some("(c) 2026 Grace"),
            "{name}"
        );
        assert_eq!(summary.orientation, 1, "{name}");
    }
}

#[test]
fn set_with_empty_fields_changes_nothing() {
    let source = fixture("photo.jpg");
    assert_eq!(metadata::set(&source, &fields(" ", "")), Ok(source.clone()));
}

#[test]
fn set_refuses_overlong_fields() {
    let long = "a".repeat(MAX_FIELD_LENGTH + 1);
    let result = metadata::set(&fixture("photo.jpg"), &fields(&long, ""));
    assert!(matches!(result, Err(CodecError::TooLarge(_))), "{result:?}");
    let exact = "a".repeat(MAX_FIELD_LENGTH);
    assert!(metadata::set(&fixture("photo.jpg"), &fields("", &exact)).is_ok());
}

#[test]
fn orientation_can_be_set_in_place() {
    let exif = metadata::read(&fixture("oriented.jpg"))
        .expect("reads")
        .exif
        .expect("EXIF");
    assert_eq!(parse_exif(Some(&exif)).orientation, 6);
    let upright = set_exif_orientation(&exif, 1);
    assert_eq!(upright.len(), exif.len());
    assert_eq!(parse_exif(Some(&upright)).orientation, 1);
}

fn be16(value: u16) -> [u8; 2] {
    value.to_be_bytes()
}

fn be32(value: usize) -> [u8; 4] {
    u32::try_from(value).expect("small file").to_be_bytes()
}

fn boxed(kind: [u8; 4], body: &[u8]) -> Vec<u8> {
    [be32(8 + body.len()).as_slice(), &kind, body].concat()
}

fn full_box(kind: [u8; 4], version: u8, body: &[u8]) -> Vec<u8> {
    boxed(kind, &[[version, 0, 0, 0].as_slice(), body].concat())
}

/// An `iinf` with an EXIF item 1 and an XMP item 2, and the `ftyp` and `hdlr` around it.
fn avif_head() -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let infe = |id: u16, kind: &[u8; 4], extra: &[u8]| {
        full_box(
            *b"infe",
            2,
            &[be16(id).as_slice(), &be16(0), kind, &[0u8], extra].concat(),
        )
    };
    let iinf = full_box(
        *b"iinf",
        0,
        &[
            be16(2).as_slice(),
            &infe(1, b"Exif", &[]),
            &infe(2, b"mime", b"application/rdf+xml\0"),
        ]
        .concat(),
    );
    let ftyp = boxed(*b"ftyp", b"avif\0\0\0\0avifmif1");
    let hdlr = full_box(*b"hdlr", 0, b"\0\0\0\0pict\0\0\0\0\0\0\0\0\0\0\0\0\0");
    (ftyp, hdlr, iinf)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Layout {
    /// Each item in one extent in `mdat`, with `iloc` version 0.
    Whole,
    /// Each item in two extents in `mdat`.
    Split,
    /// Both items in the `meta` box's `idat`.
    Idat,
    /// Both items built from other items.
    OtherItem,
}

/// An AVIF file holding only metadata items, laid out as `layout` says.
fn avif_with_metadata(layout: Layout, exif: &[u8], xmp: &[u8]) -> Vec<u8> {
    let payloads = [[[0u8; 4].as_slice(), exif].concat(), xmp.to_vec()];
    let data = payloads.concat();
    let (ftyp, hdlr, iinf) = avif_head();
    let construction: u16 = match layout {
        Layout::Whole | Layout::Split => 0,
        Layout::Idat => 1,
        Layout::OtherItem => 2,
    };
    let build = |data_start: usize| {
        let mut at = if matches!(layout, Layout::Whole | Layout::Split) {
            data_start
        } else {
            0
        };
        let mut entries = Vec::new();
        for (index, payload) in payloads.iter().enumerate() {
            let half = payload.len() / 2;
            let extents = if layout == Layout::Split {
                vec![(at, half), (at + half, payload.len() - half)]
            } else {
                vec![(at, payload.len())]
            };
            at += payload.len();
            entries.extend_from_slice(&be16(u16::try_from(index + 1).expect("two items")));
            if layout != Layout::Whole {
                entries.extend_from_slice(&be16(construction));
            }
            entries.extend_from_slice(&be16(0));
            entries.extend_from_slice(&be16(u16::try_from(extents.len()).expect("two extents")));
            for (offset, length) in extents {
                entries.extend_from_slice(&be32(offset));
                entries.extend_from_slice(&be32(length));
            }
        }
        let version = u8::from(layout != Layout::Whole);
        let iloc = full_box(
            *b"iloc",
            version,
            &[[0x44u8, 0x00].as_slice(), &be16(2), &entries].concat(),
        );
        let idat = if layout == Layout::Idat {
            boxed(*b"idat", &data)
        } else {
            Vec::new()
        };
        [
            ftyp.as_slice(),
            &full_box(
                *b"meta",
                0,
                &[hdlr.as_slice(), &iinf, &iloc, &idat].concat(),
            ),
        ]
        .concat()
    };
    let head = build(0);
    let mdat = if matches!(layout, Layout::Whole | Layout::Split) {
        boxed(*b"mdat", &data)
    } else {
        boxed(*b"mdat", &[])
    };
    [build(head.len() + 8).as_slice(), &mdat].concat()
}

#[test]
fn avif_metadata_items_are_read_and_cleared_in_place() {
    let exif = photo_exif();
    for layout in [Layout::Whole, Layout::Split, Layout::Idat] {
        let file = avif_with_metadata(layout, &exif, XMP);
        let read = metadata::read(&file).expect("reads");
        assert_photo_exif(read.exif.as_deref(), 1, true);
        assert_eq!(read.xmp.as_deref(), Some(XMP), "{layout:?}");

        let location = metadata::stripped(&read, &keep(StripMode::Location));
        let written = metadata::write(&file, &location).expect("writes");
        assert_eq!(written.dropped, Vec::new(), "{layout:?}");
        assert_eq!(written.bytes.len(), file.len(), "{layout:?}");
        let after = metadata::read(&written.bytes).expect("reads");
        assert_photo_exif(after.exif.as_deref(), 1, false);
        let xmp = after.xmp.expect("XMP remains");
        assert!(!contains(&xmp, b"GPS"), "{layout:?}");
        assert!(contains(&xmp, b"(c) Ada"), "{layout:?}");

        let bare = metadata::write(&file, &Metadata::default()).expect("writes");
        assert_eq!(bare.bytes.len(), file.len(), "{layout:?}");
        assert_eq!(
            metadata::read(&bare.bytes),
            Ok(Metadata::default()),
            "{layout:?}"
        );
        assert!(!contains(&bare.bytes, b"Ada Example"), "{layout:?}");
        assert!(!contains(&bare.bytes, b"GPSLatitude"), "{layout:?}");
    }
}

#[test]
fn avif_metadata_built_from_other_items_is_read_but_not_edited() {
    let file = avif_with_metadata(Layout::OtherItem, &photo_exif(), XMP);
    assert_eq!(metadata::read(&file), Ok(Metadata::default()));
    assert!(matches!(
        metadata::write(&file, &Metadata::default()),
        Err(CodecError::Unsupported {
            format: Format::Avif,
            ..
        })
    ));
}

/// A photo as phones save a motion photo: a second picture and a video follow its end marker.
fn motion_photo(photo: &[u8]) -> Vec<u8> {
    let video = boxed(*b"udta", b"\xa9xyz+51.5000-000.1167/");
    [
        photo,
        photo,
        &boxed(*b"ftyp", b"mp42\0\0\0\0mp42isom"),
        &video,
    ]
    .concat()
}

#[test]
fn strip_cuts_the_second_picture_and_the_video_off_a_jpeg() {
    let photo = fixture("photo.jpg");
    let motion = motion_photo(&photo);
    for mode in [StripMode::All, StripMode::Location, StripMode::Copyright] {
        let stripped = metadata::strip(&motion, &keep(mode)).expect("strips");
        assert_eq!(
            Ok(&stripped),
            metadata::strip(&photo, &keep(mode)).as_ref(),
            "{mode:?}"
        );
        assert!(!contains(&stripped, b"+51.5000"), "{mode:?}");
        assert_eq!(jpeg_scan(&stripped), jpeg_scan(&photo), "{mode:?}");
        assert_eq!(decoded(&stripped).image, decoded(&photo).image, "{mode:?}");
    }
}

#[test]
fn strip_cuts_segments_out_from_between_jpeg_scans() {
    let photo = fixture("plain.jpg");
    let (image, end) = photo.split_at(photo.len() - 2);
    let marked = [
        image,
        b"\xff\xfe\x00\x08London",
        b"\xff\xe5\x00\x07Paris",
        end,
    ]
    .concat();
    assert_eq!(metadata::strip(&marked, &keep(StripMode::All)), Ok(photo));
}

#[test]
fn strip_reads_fill_bytes_before_a_jpeg_marker() {
    let photo = fixture("photo.jpg");
    let filled = [&photo[..2], b"\xff\xff", &photo[2..]].concat();
    let stripped = metadata::strip(&filled, &keep(StripMode::All)).expect("strips");
    assert_eq!(Ok(stripped), metadata::strip(&photo, &keep(StripMode::All)));
}

#[test]
fn strip_leaves_a_jpeg_without_an_end_marker_as_it_is() {
    let photo = fixture("plain.jpg");
    let cut_short = photo[..photo.len() - 2].to_vec();
    assert_eq!(
        metadata::strip(&cut_short, &keep(StripMode::All)),
        Ok(cut_short)
    );
}

#[test]
fn strip_blanks_the_video_of_an_avif_or_heic_motion_photo() {
    for name in ["photo.avif", "photo.heic"] {
        let photo = fixture(name);
        let video = boxed(*b"mpvd", b"London video");
        let motion = [photo.as_slice(), &video, b"SEFT trailer"].concat();
        let stripped = metadata::strip(&motion, &keep(StripMode::All)).expect(name);
        assert_eq!(stripped.len(), photo.len() + video.len(), "{name}");
        for left in [b"London".as_slice(), b"mpvd", b"SEFT"] {
            assert!(!contains(&stripped, left), "{name}");
        }
        assert_eq!(decoded(&stripped).image, decoded(&photo).image, "{name}");
    }
}

#[test]
fn strip_drops_webp_chunks_that_are_not_part_of_the_picture() {
    let picture = webp_chunks(&fixture("photo.webp"));
    let mut chunks: Vec<(&[u8; 4], &[u8])> = picture
        .iter()
        .map(|(kind, data)| (kind, data.as_slice()))
        .collect();
    chunks.push((b"NOTE", b"London"));
    let stripped = metadata::strip(&riff(&chunks), &keep(StripMode::All)).expect("strips");
    assert_eq!(webp_chunks(&stripped), picture);
}
