//! A small PDF writer, as `file-items/pdf.ts` writes them: one image per page, drawn into a box on
//! the page. JPEG files are embedded as they are (`DCTDecode`); other pixels as zlib-compressed RGB
//! (`FlateDecode`). Object 1 is the catalog, object 2 the page tree, and each page takes three
//! objects: the page, its content stream and its image.

use std::fmt::Write as _;
use std::io::Write;

use flate2::Compression;
use flate2::write::ZlibEncoder;

use crate::error::{NodeError, codes};

/// How an image's data is compressed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PdfFilter {
    /// A JPEG file.
    Dct,
    /// zlib-compressed samples.
    Flate,
}

/// The colour space of an image's samples.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PdfColours {
    /// Three samples per pixel.
    Rgb,
    /// One sample per pixel.
    Gray,
}

/// An image to place on a page (`PdfImage`).
#[derive(Debug, Clone)]
pub(crate) struct PdfImage {
    pub width: u32,
    pub height: u32,
    pub colours: PdfColours,
    pub filter: PdfFilter,
    pub data: Vec<u8>,
}

/// A rectangle in points from the bottom left corner of the page.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct PdfBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A page: its size in points and the box its image fills (`PdfPage`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct PdfPageLayout {
    pub width: f64,
    pub height: f64,
    pub image_box: PdfBox,
}

/// A number with at most two decimals and no trailing zeros, as PDF readers expect
/// (`String(Number(value.toFixed(2)))`).
pub(crate) fn number(value: f64) -> String {
    let fixed = format!("{value:.2}");
    let trimmed = fixed.trim_end_matches('0').trim_end_matches('.');
    match trimmed {
        "" | "-0" => "0".to_owned(),
        other => other.to_owned(),
    }
}

fn too_large() -> NodeError {
    NodeError::new(
        codes::CODEC_FAILED,
        "The PDF is larger than Hexlode can write.",
    )
}

/// Builds a PDF one page at a time (`createPdfWriter`).
pub(crate) struct PdfWriter {
    bytes: Vec<u8>,
    /// Byte offsets of objects, by object number less one.
    offsets: Vec<Option<usize>>,
    pages: Vec<usize>,
    next: usize,
}

impl PdfWriter {
    /// A writer with the header written.
    pub(crate) fn new() -> Self {
        let mut bytes = b"%PDF-1.7\n".to_vec();
        // A comment of high bytes, so tools treat the file as binary.
        bytes.extend_from_slice(&[0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
        Self {
            bytes,
            offsets: Vec::new(),
            pages: Vec::new(),
            next: 3,
        }
    }

    fn object(&mut self, id: usize, body: &str, stream: Option<&[u8]>) {
        if self.offsets.len() < id {
            self.offsets.resize(id, None);
        }
        if let Some(slot) = id
            .checked_sub(1)
            .and_then(|index| self.offsets.get_mut(index))
        {
            *slot = Some(self.bytes.len());
        }
        self.bytes
            .extend_from_slice(format!("{id} 0 obj\n{body}\n").as_bytes());
        if let Some(stream) = stream {
            self.bytes.extend_from_slice(b"stream\n");
            self.bytes.extend_from_slice(stream);
            self.bytes.extend_from_slice(b"\nendstream\n");
        }
        self.bytes.extend_from_slice(b"endobj\n");
    }

    /// Adds a page showing one image (`addPage`).
    pub(crate) fn add_page(&mut self, layout: &PdfPageLayout, image: &PdfImage) {
        let (page, content, picture) = (self.next, self.next + 1, self.next + 2);
        self.next += 3;
        let colours = match image.colours {
            PdfColours::Rgb => "DeviceRGB",
            PdfColours::Gray => "DeviceGray",
        };
        let filter = match image.filter {
            PdfFilter::Dct => "DCTDecode",
            PdfFilter::Flate => "FlateDecode",
        };
        self.object(
            picture,
            &format!(
                "<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /{colours} /BitsPerComponent 8 /Filter /{filter} /Length {} >>",
                image.width,
                image.height,
                image.data.len()
            ),
            Some(&image.data),
        );
        let placed = layout.image_box;
        let drawing = format!(
            "q {} 0 0 {} {} {} cm /Im0 Do Q",
            number(placed.width),
            number(placed.height),
            number(placed.x),
            number(placed.y)
        );
        self.object(
            content,
            &format!("<< /Length {} >>", drawing.len()),
            Some(drawing.as_bytes()),
        );
        self.object(
            page,
            &format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /XObject << /Im0 {picture} 0 R >> >> /Contents {content} 0 R >>",
                number(layout.width),
                number(layout.height)
            ),
            None,
        );
        self.pages.push(page);
    }

    /// Writes the page tree, catalog, information, cross-reference table and trailer (`finish`).
    pub(crate) fn finish(mut self) -> Result<Vec<u8>, NodeError> {
        let info = self.next;
        let kids: Vec<String> = self.pages.iter().map(|id| format!("{id} 0 R")).collect();
        self.object(
            2,
            &format!(
                "<< /Type /Pages /Kids [{}] /Count {} >>",
                kids.join(" "),
                self.pages.len()
            ),
            None,
        );
        self.object(1, "<< /Type /Catalog /Pages 2 0 R >>", None);
        self.object(info, "<< /Producer (Hexlode) >>", None);
        let xref = self.bytes.len();
        let size = info + 1;
        let mut table = format!("xref\n0 {size}\n0000000000 65535 f \n");
        for offset in &self.offsets {
            let offset = offset.unwrap_or(0);
            // Cross-reference offsets have ten digits.
            if u64::try_from(offset).unwrap_or(u64::MAX) > 9_999_999_999 {
                return Err(too_large());
            }
            // Writing to a String cannot fail.
            let _ = writeln!(table, "{offset:010} 00000 n ");
        }
        self.bytes.extend_from_slice(table.as_bytes());
        self.bytes.extend_from_slice(
            format!("trailer\n<< /Size {size} /Root 1 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n")
                .as_bytes(),
        );
        Ok(self.bytes)
    }
}

/// zlib-compressed bytes, the format `FlateDecode` reads.
pub(crate) fn deflate(bytes: &[u8]) -> Result<Vec<u8>, NodeError> {
    let failed = |error: std::io::Error| {
        NodeError::new(codes::CODEC_FAILED, format!("Compressing failed: {error}"))
    };
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes).map_err(failed)?;
    encoder.finish().map_err(failed)
}

/// The colour components of a baseline or progressive JPEG: 1 grey, 3 colour, 4 CMYK
/// (`jpegComponents`).
pub(crate) fn jpeg_components(bytes: &[u8]) -> Option<u8> {
    let mut at = 2_usize;
    while at.checked_add(9)? < bytes.len() {
        if *bytes.get(at)? != 0xff {
            return None;
        }
        let marker = *bytes.get(at + 1)?;
        let size = (usize::from(*bytes.get(at + 2)?) << 8) | usize::from(*bytes.get(at + 3)?);
        if matches!(marker, 0xc0..=0xc2) {
            return bytes.get(at + 9).copied();
        }
        if marker == 0xda || size < 2 {
            return None;
        }
        at = at.checked_add(2 + size)?;
    }
    None
}

/// True when a JPEG's image data reaches its end marker, which a cut-off file never does
/// (`jpegIsComplete`).
pub(crate) fn jpeg_is_complete(bytes: &[u8]) -> bool {
    let mut at = 2_usize;
    // The segments before the image data, whose own thumbnails may hold an end marker.
    while let Some(&[0xff, marker, high, low]) = bytes.get(at..at.saturating_add(4)) {
        if marker == 0xda {
            return bytes
                .get(at..)
                .is_some_and(|data| data.windows(2).any(|pair| pair == [0xff, 0xd9]));
        }
        at = at.saturating_add(2 + usize::from(u16::from_be_bytes([high, low])));
    }
    false
}

#[cfg(test)]
pub(crate) mod tests {
    //! Reads written PDFs back, for the tests of this module and of Images to PDF.

    use std::io::Read;

    use super::*;

    /// One page of a PDF read back: its media box, its image's dictionary and the image's data.
    pub(crate) struct ReadPage {
        pub media_box: [f64; 4],
        pub image: String,
        pub data: Vec<u8>,
    }

    fn find(bytes: &[u8], needle: &[u8], from: usize) -> Option<usize> {
        bytes
            .get(from..)?
            .windows(needle.len())
            .position(|window| window == needle)
            .map(|at| at + from)
    }

    fn text_between(bytes: &[u8], start: usize, end: &[u8]) -> String {
        let stop = find(bytes, end, start).unwrap();
        String::from_utf8_lossy(&bytes[start..stop]).into_owned()
    }

    /// The object's dictionary text and its stream, found through the cross-reference table.
    fn object(bytes: &[u8], offsets: &[usize], id: usize) -> (String, Option<Vec<u8>>) {
        let at = offsets[id - 1];
        let header = format!("{id} 0 obj\n");
        assert!(
            bytes[at..].starts_with(header.as_bytes()),
            "object {id} is not where xref says"
        );
        let body_start = at + header.len();
        let body = text_between(bytes, body_start, b"\n");
        let after = body_start + body.len() + 1;
        if !bytes[after..].starts_with(b"stream\n") {
            return (body, None);
        }
        let length: usize = body
            .split("/Length ")
            .nth(1)
            .and_then(|rest| rest.split_whitespace().next())
            .unwrap()
            .parse()
            .unwrap();
        let data_start = after + b"stream\n".len();
        let data = bytes[data_start..data_start + length].to_vec();
        assert!(bytes[data_start + length..].starts_with(b"\nendstream\nendobj\n"));
        (body, Some(data))
    }

    fn reference(text: &str, key: &str) -> usize {
        text.split(key)
            .nth(1)
            .and_then(|rest| rest.split_whitespace().next())
            .unwrap()
            .parse()
            .unwrap()
    }

    /// Parses a PDF written by [`PdfWriter`] through its trailer and cross-reference table,
    /// checking every offset, and returns its pages in order.
    pub(crate) fn read_pdf(bytes: &[u8]) -> Vec<ReadPage> {
        assert!(bytes.starts_with(b"%PDF-1.7\n"));
        assert!(bytes.ends_with(b"%%EOF\n"));
        let startxref = find(bytes, b"startxref\n", 0).unwrap();
        let xref: usize = text_between(bytes, startxref + 10, b"\n").parse().unwrap();
        assert!(bytes[xref..].starts_with(b"xref\n0 "));
        let size: usize = text_between(bytes, xref + 7, b"\n").parse().unwrap();
        let rows_start = find(bytes, b"0000000000 65535 f \n", xref).unwrap() + 20;
        let offsets: Vec<usize> = (0..size - 1)
            .map(|row| {
                let at = rows_start + row * 20;
                assert_eq!(&bytes[at + 10..at + 20], b" 00000 n \n");
                text_between(bytes, at, b" ").parse().unwrap()
            })
            .collect();
        let trailer = text_between(
            bytes,
            find(bytes, b"trailer\n", xref).unwrap(),
            b"startxref",
        );
        assert!(trailer.contains(&format!("/Size {size}")));
        let (catalog, _) = object(bytes, &offsets, reference(&trailer, "/Root "));
        assert!(catalog.contains("/Type /Catalog"));
        let (tree, _) = object(bytes, &offsets, reference(&catalog, "/Pages "));
        let kids: Vec<usize> = tree
            .split("/Kids [")
            .nth(1)
            .unwrap()
            .split(']')
            .next()
            .unwrap()
            .split(" 0 R")
            .filter_map(|id| id.trim().parse().ok())
            .collect();
        assert_eq!(reference(&tree, "/Count "), kids.len());
        kids.into_iter()
            .map(|id| {
                let (page, _) = object(bytes, &offsets, id);
                assert!(page.contains("/Type /Page "));
                let media: Vec<f64> = page
                    .split("/MediaBox [")
                    .nth(1)
                    .unwrap()
                    .split(']')
                    .next()
                    .unwrap()
                    .split_whitespace()
                    .map(|value| value.parse().unwrap())
                    .collect();
                let (_, content) = object(bytes, &offsets, reference(&page, "/Contents "));
                let content = String::from_utf8(content.unwrap()).unwrap();
                assert!(content.starts_with("q ") && content.ends_with(" cm /Im0 Do Q"));
                let (image, data) = object(bytes, &offsets, reference(&page, "/Im0 "));
                ReadPage {
                    media_box: [media[0], media[1], media[2], media[3]],
                    image,
                    data: data.unwrap(),
                }
            })
            .collect()
    }

    /// Inflates zlib data.
    pub(crate) fn inflate(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(bytes)
            .read_to_end(&mut out)
            .unwrap();
        out
    }

    /// Whether two boxes agree to a hundredth of a point.
    pub(crate) fn same(actual: [f64; 4], expected: [f64; 4]) -> bool {
        actual
            .iter()
            .zip(expected)
            .all(|(actual, expected)| (actual - expected).abs() < 0.01)
    }

    #[test]
    fn numbers_have_at_most_two_decimals() {
        assert_eq!(number(595.28), "595.28");
        assert_eq!(number(28.346_456), "28.35");
        assert_eq!(number(612.0), "612");
        assert_eq!(number(0.0), "0");
        assert_eq!(number(10.5), "10.5");
        assert_eq!(number(-0.001), "0");
    }

    #[test]
    fn written_files_read_back_page_by_page() {
        let mut writer = PdfWriter::new();
        let rgb = deflate(&[255, 0, 0, 0, 0, 255]).unwrap();
        writer.add_page(
            &PdfPageLayout {
                width: 612.0,
                height: 792.0,
                image_box: PdfBox {
                    x: 10.0,
                    y: 20.0,
                    width: 100.0,
                    height: 50.0,
                },
            },
            &PdfImage {
                width: 2,
                height: 1,
                colours: PdfColours::Rgb,
                filter: PdfFilter::Flate,
                data: rgb,
            },
        );
        writer.add_page(
            &PdfPageLayout {
                width: 1.5,
                height: 0.75,
                image_box: PdfBox {
                    x: 0.0,
                    y: 0.0,
                    width: 1.5,
                    height: 0.75,
                },
            },
            &PdfImage {
                width: 1,
                height: 1,
                colours: PdfColours::Gray,
                filter: PdfFilter::Dct,
                data: vec![1, 2, 3],
            },
        );
        let bytes = writer.finish().unwrap();
        let pages = read_pdf(&bytes);
        assert_eq!(pages.len(), 2);
        assert!(same(pages[0].media_box, [0.0, 0.0, 612.0, 792.0]));
        assert!(
            pages[0]
                .image
                .contains("/Width 2 /Height 1 /ColorSpace /DeviceRGB")
        );
        assert!(pages[0].image.contains("/Filter /FlateDecode"));
        assert_eq!(inflate(&pages[0].data), [255, 0, 0, 0, 0, 255]);
        assert!(same(pages[1].media_box, [0.0, 0.0, 1.5, 0.75]));
        assert!(pages[1].image.contains("/ColorSpace /DeviceGray"));
        assert_eq!(pages[1].data, [1, 2, 3]);
    }

    #[test]
    fn jpeg_components_come_from_the_frame_header() {
        // SOI, an APP0 segment of 4 bytes, then a baseline frame header with 3 components.
        let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
        jpeg.extend_from_slice(&[0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, 0x03]);
        jpeg.extend_from_slice(&[0; 12]);
        assert_eq!(jpeg_components(&jpeg), Some(3));
        assert_eq!(jpeg_components(&jpeg[..12]), None);
        assert_eq!(
            jpeg_components(&[0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]),
            None
        );
        let mut endless = vec![0xff, 0xd8];
        endless.extend_from_slice(&[0xff, 0xe0, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(jpeg_components(&endless), None);
    }
}
