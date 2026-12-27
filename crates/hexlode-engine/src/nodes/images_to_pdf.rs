//! Images to PDF: a combining node that writes one page per image into a PDF document (ADR
//! 0012). Upright grey or RGB JPEG files go in as they are; other images are flattened on white
//! and stored as JPEG or zlib-compressed samples.

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::ImagesToPdfSettings;
use hexlode_format::catalogue::output::{
    ChromaSubsampling, EncoderSettings, JpegSettings, PageOrientation, PageSize, PdfCompression,
};

use crate::codec;
use crate::compose::{WHITE, flatten};
use crate::error::NodeError;
use crate::file_item::{file_item, stem_of};
use crate::image::{image_of, pixels_of};
use crate::item::{ImageMetadata, Item, SourceMeta};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pdf::{
    PdfBox, PdfColours, PdfFilter, PdfImage, PdfPageLayout, PdfWriter, deflate, jpeg_components,
    jpeg_is_complete,
};
use crate::pixels::Pixels;

const LABEL: &str = "Images to PDF";

/// A4 and US Letter, in points.
const A4: (f64, f64) = (595.28, 841.89);
const LETTER: (f64, f64) = (612.0, 792.0);
/// Points per pixel when a page takes the image's size: 72 points per inch at 96 pixels.
const POINTS_PER_PIXEL: f64 = 0.75;
const POINTS_PER_MILLIMETRE: f64 = 72.0 / 25.4;

/// The JPEG file itself, when a PDF can show it as it is: upright, grey or RGB
/// (`embeddableJpeg`).
fn embeddable_jpeg(item: &Item) -> Option<PdfImage> {
    let image = item.image()?;
    let encoded = image.encoded.as_ref()?;
    if item.meta.format != ItemFormat::Jpeg || item.meta.orientation() != 1 {
        return None;
    }
    // A cut-off file is decoded instead, so it fails here and not in the reader's PDF viewer.
    if !jpeg_is_complete(encoded) {
        return None;
    }
    let colours = match jpeg_components(encoded)? {
        1 => PdfColours::Gray,
        3 => PdfColours::Rgb,
        _ => return None,
    };
    Some(PdfImage {
        width: item.meta.width.unwrap_or(0),
        height: item.meta.height.unwrap_or(0),
        colours,
        filter: PdfFilter::Dct,
        data: encoded.to_vec(),
    })
}

/// The pixels as a page image (`encodePixels`). Pages are white, so transparency becomes white.
fn encode_pixels(pixels: &Pixels, settings: &ImagesToPdfSettings) -> Result<PdfImage, NodeError> {
    let opaque = flatten(pixels, WHITE);
    let (width, height) = (opaque.width, opaque.height);
    if settings.compression == PdfCompression::Jpeg {
        let encoder = EncoderSettings::Jpeg(JpegSettings {
            quality: settings.quality,
            progressive: false,
            chroma_subsampling: ChromaSubsampling::Yuv420,
        });
        let data = codec::encode(&opaque, &encoder, &ImageMetadata::default())?.bytes;
        return Ok(PdfImage {
            width,
            height,
            colours: PdfColours::Rgb,
            filter: PdfFilter::Dct,
            data,
        });
    }
    let rgb: Vec<u8> = opaque
        .data
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
        .collect();
    Ok(PdfImage {
        width,
        height,
        colours: PdfColours::Rgb,
        filter: PdfFilter::Flate,
        data: deflate(&rgb)?,
    })
}

/// The page for an image and the box the image fills, centred inside the margins (`layout`).
pub(crate) fn layout(width: u32, height: u32, settings: &ImagesToPdfSettings) -> PdfPageLayout {
    let margin = settings.margin * POINTS_PER_MILLIMETRE;
    let (image_width, image_height) = (f64::from(width.max(1)), f64::from(height.max(1)));
    let paper = match settings.page_size {
        PageSize::Image => {
            let width = image_width * POINTS_PER_PIXEL;
            let height = image_height * POINTS_PER_PIXEL;
            return PdfPageLayout {
                width: width + margin * 2.0,
                height: height + margin * 2.0,
                image_box: PdfBox {
                    x: margin,
                    y: margin,
                    width,
                    height,
                },
            };
        }
        PageSize::A4 => A4,
        PageSize::Letter => LETTER,
    };
    let landscape = settings.orientation == PageOrientation::Landscape
        || (settings.orientation == PageOrientation::Auto && width > height);
    let (page_width, page_height) = if landscape { (paper.1, paper.0) } else { paper };
    let room_width = page_width - margin * 2.0;
    let room_height = page_height - margin * 2.0;
    let factor = (room_width / image_width).min(room_height / image_height);
    let box_width = image_width * factor;
    let box_height = image_height * factor;
    PdfPageLayout {
        width: page_width,
        height: page_height,
        image_box: PdfBox {
            x: (page_width - box_width) / 2.0,
            y: (page_height - box_height) / 2.0,
            width: box_width,
            height: box_height,
        },
    }
}

/// The Images to PDF node.
pub struct ImagesToPdf {
    settings: ImagesToPdfSettings,
}

impl ImagesToPdf {
    /// Images to PDF with its settings.
    pub fn new(settings: ImagesToPdfSettings) -> Self {
        Self { settings }
    }
}

impl Node for ImagesToPdf {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::All { items, .. } = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let mut writer = PdfWriter::new();
        let mut bytes_in: u64 = 0;
        let mut pages = 0_usize;
        let mut failed = Vec::new();
        for (input, item) in items.enumerate() {
            let image = image_of(&item, LABEL)?;
            let page = if let Some(page) = embeddable_jpeg(&item) {
                page
            } else {
                let stored = match pixels_of(image, context) {
                    Ok(stored) => stored,
                    Err(error) => {
                        failed.push(NodeResult::Failed { input, error });
                        continue;
                    }
                };
                let upright = stored
                    .as_ref()
                    .clone()
                    .apply_orientation(item.meta.orientation());
                encode_pixels(&upright, &self.settings)?
            };
            pages += 1;
            writer.add_page(&layout(page.width, page.height, &self.settings), &page);
            bytes_in = bytes_in.saturating_add(item.meta.size.unwrap_or(0));
        }
        if pages == 0 {
            return Ok(failed);
        }
        let trimmed = self.settings.name.trim();
        let name = format!(
            "{}.pdf",
            stem_of(if trimmed.is_empty() {
                "images"
            } else {
                trimmed
            })
        );
        let source = SourceMeta {
            size: bytes_in,
            format: ItemFormat::Pdf,
            width: None,
            height: None,
        };
        let mut results = vec![NodeResult::out(file_item(
            ItemFormat::Pdf,
            name,
            writer.finish()?,
            source,
        ))];
        results.append(&mut failed);
        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::captured::testing::{outputs, run_all};
    use crate::item::Payload;
    use crate::node::testing::Harness;
    use crate::pdf::tests::{inflate, read_pdf, same};
    use crate::source::tests::{alpha_item, pixel_item};

    fn settings(page_size: PageSize, compression: PdfCompression) -> ImagesToPdfSettings {
        ImagesToPdfSettings {
            page_size,
            compression,
            ..ImagesToPdfSettings::default()
        }
    }

    fn pdf(settings: ImagesToPdfSettings, items: Vec<Item>) -> Item {
        let results =
            outputs(run_all(&Harness::new(), &ImagesToPdf::new(settings), items).unwrap());
        assert_eq!(results.len(), 1);
        results.into_iter().next().unwrap().1
    }

    fn bytes(item: &Item) -> &[u8] {
        let Payload::File(file) = &item.payload else {
            panic!("expected a file");
        };
        &file.bytes
    }

    #[test]
    fn paper_pages_turn_for_wide_images_and_centre_them() {
        let wide = layout(400, 200, &ImagesToPdfSettings::default());
        assert!((wide.width - 841.89).abs() < 1e-9 && (wide.height - 595.28).abs() < 1e-9);
        let margin = 10.0 * POINTS_PER_MILLIMETRE;
        // The width limits a 2:1 image on landscape A4.
        let room = 841.89 - margin * 2.0;
        assert!((wide.image_box.width - room).abs() < 1e-9);
        assert!((wide.image_box.x - margin).abs() < 1e-9);
        let tall = layout(200, 400, &ImagesToPdfSettings::default());
        assert!((tall.width - 595.28).abs() < 1e-9);
        let image = layout(
            40,
            20,
            &ImagesToPdfSettings {
                page_size: PageSize::Image,
                margin: 0.0,
                ..ImagesToPdfSettings::default()
            },
        );
        assert!((image.width - 30.0).abs() < 1e-9 && (image.height - 15.0).abs() < 1e-9);
    }

    #[test]
    fn each_image_is_a_page_in_order() {
        let item = pdf(
            settings(PageSize::A4, PdfCompression::Jpeg),
            vec![
                pixel_item("a.png", 48, 32, 1),
                pixel_item("b.png", 32, 48, 6),
            ],
        );
        assert_eq!(item.meta.name, "images.pdf");
        assert_eq!(item.meta.format, ItemFormat::Pdf);
        assert_eq!(item.meta.source.format, ItemFormat::Pdf);
        let pages = read_pdf(bytes(&item));
        assert_eq!(pages.len(), 2);
        assert!(same(pages[0].media_box, [0.0, 0.0, 841.89, 595.28]));
        // The second image is stored 32 by 48 and turned: 48 by 32 upright, so its page turns too.
        assert!(same(pages[1].media_box, [0.0, 0.0, 841.89, 595.28]));
        assert!(
            pages[0].image.contains("/Filter /DCTDecode"),
            "{}",
            pages[0].image
        );
        let decoded = codec::decode(&pages[1].data, &crate::limits::ItemLimits::default()).unwrap();
        assert_eq!((decoded.width, decoded.height), (48, 32));
        // A page Hexlode encodes is a baseline JPEG, as the browser writes it.
        assert!(pages[1].data.windows(2).any(|pair| pair == [0xff, 0xc0]));
    }

    #[test]
    fn lossless_pages_keep_exact_samples_on_white() {
        let item = pdf(
            ImagesToPdfSettings {
                name: "trip/album.pdf".to_owned(),
                ..settings(PageSize::Image, PdfCompression::Lossless)
            },
            vec![alpha_item()],
        );
        assert_eq!(item.meta.name, "album.pdf");
        let pages = read_pdf(bytes(&item));
        assert_eq!(pages.len(), 1);
        assert!(
            pages[0].image.contains("/Filter /FlateDecode"),
            "{}",
            pages[0].image
        );
        let margin = 10.0 * POINTS_PER_MILLIMETRE;
        assert!(same(
            pages[0].media_box,
            [0.0, 0.0, 3.0 + margin * 2.0, 3.0 + margin * 2.0]
        ));
        let samples = inflate(&pages[0].data);
        assert_eq!(samples.len(), 4 * 4 * 3);
        // Transparent top half on white; bottom half red then blue.
        assert_eq!(&samples[..3], &[255, 255, 255]);
        assert_eq!(&samples[24..27], &[255, 0, 0]);
        assert_eq!(&samples[33..36], &[0, 0, 255]);
    }

    #[test]
    fn upright_jpeg_files_go_in_unchanged() {
        let pixels = crate::source::tests::halves(16, 8);
        let jpeg = codec::encode(
            &pixels,
            &EncoderSettings::default_for(ItemFormat::Jpeg).unwrap(),
            &ImageMetadata::default(),
        )
        .unwrap()
        .bytes;
        let mut item = crate::source::tests::encoded_item("photo.jpg", &jpeg);
        item.meta.format = ItemFormat::Jpeg;
        item.meta.width = Some(16);
        item.meta.height = Some(8);
        item.meta.size = Some(100);
        let pdf_item = pdf(settings(PageSize::A4, PdfCompression::Lossless), vec![item]);
        assert_eq!(pdf_item.meta.source.size, 100);
        let pages = read_pdf(bytes(&pdf_item));
        assert_eq!(pages[0].data, jpeg);
        assert!(pages[0].image.contains("/Width 16"), "{}", pages[0].image);
    }
}
